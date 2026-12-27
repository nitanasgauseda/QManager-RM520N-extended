package cgnat

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// hold keeps one port of the carrier's NAT open. Without passthrough it also accepts the connections
// and forwards them to one device; with it they arrive at the router, which has its own port forward.

const (
	maxConns = 32
	idleTime = 15 * time.Minute
)

type holdState struct {
	// starting, open (an outside service connected), closed (it could not), unverified (not checked),
	// impossible (a new public port per destination), retrying
	State     string `json:"state"`
	Public    string `json:"public"`
	Proto     string `json:"proto"`
	Port      int    `json:"port"`
	CheckedAt int64  `json:"checked_at"`
	UpdatedAt int64  `json:"updated_at"`
	Accepted  int64  `json:"accepted"`
}

type holder struct {
	srv         servers
	keepalive   []string
	checks      []string
	proto       string
	port        int
	target      string // empty with passthrough
	save        func(any)
	tick, remap time.Duration
	st          holdState
	accepted    atomic.Int64
	active      atomic.Int64
}

func (h *holder) publish(state string) {
	h.st.State, h.st.Proto, h.st.Port = state, h.proto, h.port
	h.st.UpdatedAt, h.st.Accepted = time.Now().Unix(), h.accepted.Load()
	h.save(h.st)
}

var errDependent = errors.New("the public port changes with the destination")

func (h *holder) serve() error {
	lc := net.ListenConfig{Control: reuse}
	l, err := lc.Listen(background, "tcp4", ":"+strconv.Itoa(h.port))
	if err != nil {
		return err
	}
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				time.Sleep(200 * time.Millisecond)
				continue
			}
			if h.active.Load() >= maxConns {
				c.Close()
				continue
			}
			h.active.Add(1)
			h.accepted.Add(1)
			go func() {
				defer h.active.Add(-1)
				h.forward(c)
			}()
		}
	}()
	return nil
}

func (h *holder) forward(in net.Conn) {
	defer in.Close()
	out, err := net.DialTimeout("tcp4", h.target, 5*time.Second)
	if err != nil {
		return
	}
	defer out.Close()
	done := make(chan struct{}, 2)
	pipe := func(dst, src net.Conn) {
		buf := make([]byte, 16*1024)
		for {
			// Traffic in either direction keeps both alive.
			_ = src.SetReadDeadline(time.Now().Add(idleTime))
			n, err := src.Read(buf)
			if n > 0 {
				_ = dst.SetReadDeadline(time.Now().Add(idleTime))
				if _, werr := dst.Write(buf[:n]); werr != nil {
					break
				}
			}
			if err != nil {
				break
			}
		}
		if t, ok := dst.(*net.TCPConn); ok {
			_ = t.CloseWrite()
		}
		done <- struct{}{}
	}
	go pipe(out, in)
	go pipe(in, out)
	<-done
	select {
	case <-done:
	case <-time.After(time.Minute):
	}
}

// outside asks a service on the internet to connect to the public port: 1 reached, -1 not, 0 unknown.
// The service sees our address itself; an answer about another address says nothing about this port.
func (h *holder) outside() int {
	_, port, err := net.SplitHostPort(h.st.Public)
	if err != nil {
		return 0
	}
	host, _, _ := net.SplitHostPort(h.st.Public)
	cl := &http.Client{Timeout: 15 * time.Second}
	closed := false
	for _, base := range h.checks {
		resp, err := cl.Get(base + port)
		if err != nil {
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		resp.Body.Close()
		if resp.StatusCode != 200 {
			continue
		}
		var j struct {
			IP        string `json:"ip"`
			Reachable *bool  `json:"reachable"`
		}
		switch txt := strings.TrimSpace(string(body)); {
		case txt == "1":
			return 1
		case txt == "0":
			closed = true
		case json.Unmarshal(body, &j) == nil && j.Reachable != nil && j.IP == host:
			if *j.Reachable {
				return 1
			}
			closed = true
		}
	}
	if closed {
		return -1
	}
	return 0
}

func (h *holder) verify() string {
	if h.proto == "udp" {
		return "unverified"
	}
	h.st.CheckedAt = time.Now().Unix()
	switch h.outside() {
	case 1:
		return "open"
	case -1:
		return "closed"
	}
	return "unverified"
}

// update stores the public address; true when it is new.
func (h *holder) update(got []netAddr) (bool, error) {
	if len(got) == 0 {
		return false, errors.New("no STUN server answered")
	}
	if mapping(got) == "dependent" {
		return false, errDependent
	}
	if p := got[0].String(); p != h.st.Public {
		h.st.Public = p
		return true, nil
	}
	return false, nil
}

func (h *holder) keepTCP(n int) (net.Conn, *bufio.Reader, string, error) {
	addr := h.keepalive[n%len(h.keepalive)]
	c, err := dialFrom(h.port, addr, 6*time.Second)
	if err != nil {
		return nil, nil, "", err
	}
	host, _, _ := net.SplitHostPort(addr)
	return c, bufio.NewReader(c), host, nil
}

func ping(c net.Conn, r *bufio.Reader, host string) error {
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := io.WriteString(c, "HEAD / HTTP/1.1\r\nHost: "+host+"\r\nUser-Agent: curl/8\r\nConnection: keep-alive\r\n\r\n"); err != nil {
		return err
	}
	resp, err := http.ReadResponse(r, &http.Request{Method: "HEAD"})
	if err != nil {
		return err
	}
	resp.Body.Close()
	if resp.Close {
		return io.EOF
	}
	return nil
}

// round keeps the port until something breaks. It returns errDependent when the NAT rules it out.
func (h *holder) roundTCP(n int) error {
	c, r, host, err := h.keepTCP(n)
	if err != nil {
		return err
	}
	defer c.Close()
	if err = ping(c, r, host); err != nil {
		return err
	}
	state := h.st.State
	next := time.Time{}
	recheck := time.Time{}
	for {
		if now := time.Now(); now.After(next) {
			got, _ := mapTCP(h.port, h.srv.tcp)
			changed, err := h.update(got)
			if errors.Is(err, errDependent) || (err != nil && h.st.Public == "") {
				return err
			}
			if changed || now.After(recheck) {
				state = h.verify()
				recheck = now.Add(time.Hour)
				if state != "open" {
					recheck = now.Add(10 * time.Minute)
				}
			}
			next = now.Add(h.remap)
		}
		h.publish(state)
		time.Sleep(h.tick)
		if err := ping(c, r, host); err != nil {
			return err
		}
	}
}

func (h *holder) roundUDP() error {
	c, err := listenUDP(h.port)
	if err != nil {
		return err
	}
	defer c.Close()
	addrs := resolveUDP(h.srv.udp)
	got, main, _ := mapUDP(c, addrs)
	if _, err = h.update(got); err != nil {
		return err
	}
	misses := 0
	for {
		h.publish("unverified")
		time.Sleep(h.tick)
		r, _, err := stunUDP(c, main, 0, 2)
		if err != nil {
			if misses++; misses >= 3 {
				return err
			}
			continue
		}
		misses = 0
		if _, err = h.update([]netAddr{r.mapped}); err != nil {
			return err
		}
	}
}

func (h *holder) run() error {
	h.st.State = "starting"
	h.publish("starting")
	if h.proto == "tcp" && h.target != "" {
		if err := h.serve(); err != nil {
			return err
		}
	}
	for n := 0; ; n++ {
		start := time.Now()
		var err error
		if h.proto == "udp" {
			err = h.roundUDP()
		} else {
			err = h.roundTCP(n)
		}
		if errors.Is(err, errDependent) {
			h.st.Public = ""
			h.publish("impossible")
			return err
		}
		// A keepalive server may close after many requests; that alone is no outage.
		wait := 2 * time.Second
		if time.Since(start) < time.Minute {
			if wait = time.Duration(5*(n%6+1)) * time.Second; n > 2 {
				h.publish("retrying")
			}
		} else {
			n = 0
		}
		time.Sleep(min(wait, 10*h.tick))
	}
}
