package cgnat

import (
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func answer(req []byte, ip string, port int, other string) []byte {
	b := append([]byte{1, 1, 0, 0}, req[4:20]...)
	a := func(typ uint16, ip string, port int, xor bool) {
		v := binary.BigEndian.Uint32(net.ParseIP(ip).To4())
		p := uint16(port)
		if xor {
			v ^= stunCookie
			p ^= stunCookie >> 16
		}
		x := make([]byte, 12)
		binary.BigEndian.PutUint16(x, typ)
		binary.BigEndian.PutUint16(x[2:], 8)
		x[5] = 1
		binary.BigEndian.PutUint16(x[6:], p)
		binary.BigEndian.PutUint32(x[8:], v)
		b = append(b, x...)
	}
	b = append(b, 0x80, 0x22, 0, 3, 'a', 'b', 'c', 0) // padded attribute
	a(0x20, ip, port, true)
	if other != "" {
		a(0x802c, other, 3478, false)
	}
	binary.BigEndian.PutUint16(b[2:], uint16(len(b)-20))
	return b
}

// fakeUDP answers with the public port from f; honour = also answers CHANGE-REQUEST from another address.
func fakeUDP(t *testing.T, ip string, honour bool, f func(local int) int) string {
	c, err := net.ListenPacket("udp4", ip+":0")
	if err != nil {
		t.Skip(err)
	}
	alt, _ := net.ListenPacket("udp4", "127.0.0.99:0")
	t.Cleanup(func() { c.Close(); alt.Close() })
	go func() {
		buf := make([]byte, 1500)
		for {
			n, from, err := c.ReadFrom(buf)
			if err != nil {
				return
			}
			out := net.PacketConn(c)
			if n > 20 {
				if !honour {
					continue
				}
				out = alt
			}
			_, _ = out.WriteTo(answer(buf[:n], "203.0.113.9", f(from.(*net.UDPAddr).Port), "198.51.100.7"), from)
		}
	}()
	return c.LocalAddr().String()
}

func fakeTCP(t *testing.T, ip string, f func(local int) int) string {
	l, err := net.Listen("tcp4", ip+":0")
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				b := make([]byte, 20)
				if _, err := io.ReadFull(c, b); err == nil {
					_, _ = c.Write(answer(b, "203.0.113.9", f(c.RemoteAddr().(*net.TCPAddr).Port), ""))
				}
			}()
		}
	}()
	return l.Addr().String()
}

func plus(n int) func(int) int { return func(p int) int { return p%60000 + n } }

func TestVerdicts(t *testing.T) {
	mk := func(honour bool, second int) servers {
		return servers{
			udp: []string{fakeUDP(t, "127.0.0.2", honour, plus(7)), fakeUDP(t, "127.0.0.3", honour, plus(second))},
			tcp: []string{fakeTCP(t, "127.0.0.2", plus(7)), fakeTCP(t, "127.0.0.3", plus(second))},
		}
	}
	for _, c := range []struct {
		name            string
		s               servers
		pass            bool
		filter, verdict string
	}{
		{"full cone", mk(true, 7), false, "open", "maybe"},
		{"restricted", mk(false, 7), false, "port", "unlikely"},
		{"restricted, passthrough", mk(false, 7), true, "unknown", "maybe"},
		{"symmetric", mk(false, 9), false, "port", "no"},
	} {
		n := 0
		r := runTest(c.s, c.pass, []int{1}, func(any) { n++ })
		if r.State != "done" || r.Filtering != c.filter || r.Verdict != c.verdict || r.PublicIP != "203.0.113.9" || r.PortKept || r.Lifetime != 1 || n < 4 {
			t.Errorf("%s: %+v (%d saves)", c.name, r, n)
		}
	}
	if r := runTest(servers{udp: []string{"127.0.0.1:9"}, tcp: []string{"127.0.0.1:9"}}, false, nil, func(any) {}); r.Error != "no_server" {
		t.Errorf("no server: %+v", r)
	}
}

func freePort(t *testing.T) int {
	l, err := net.Listen("tcp4", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestHold(t *testing.T) {
	echo, _ := net.Listen("tcp4", "127.0.0.1:0")
	defer echo.Close()
	go func() {
		for {
			c, err := echo.Accept()
			if err != nil {
				return
			}
			go func() { _, _ = io.Copy(c, c); c.Close() }()
		}
	}()
	keep := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer keep.Close()
	port := freePort(t)
	check := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, fmt.Sprint(port+0)) {
			w.WriteHeader(500)
			return
		}
		fmt.Fprint(w, `{"ip":"203.0.113.9","port":1,"reachable":true}`)
	}))
	defer check.Close()
	same := func(p int) int { return p }
	var mu sync.Mutex
	var last holdState
	h := &holder{
		srv:   servers{tcp: []string{fakeTCP(t, "127.0.0.2", same), fakeTCP(t, "127.0.0.3", same)}},
		proto: "tcp", port: port, target: echo.Addr().String(), keepalive: []string{strings.TrimPrefix(keep.URL, "http://")},
		checks: []string{check.URL + "/port/"}, tick: 50 * time.Millisecond, remap: 300 * time.Millisecond,
		save: func(v any) { mu.Lock(); last = v.(holdState); mu.Unlock() },
	}
	go func() { _ = h.run() }()
	time.Sleep(1200 * time.Millisecond)
	c, err := net.Dial("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprint(c, "hello")
	_ = c.(*net.TCPConn).CloseWrite()
	if b, _ := io.ReadAll(c); string(b) != "hello" {
		t.Errorf("relay gave %q", b)
	}
	time.Sleep(200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if last.State != "open" || last.Public != fmt.Sprintf("203.0.113.9:%d", port) || last.Accepted != 1 {
		t.Errorf("state %+v", last)
	}
}

func TestHoldSymmetric(t *testing.T) {
	keep := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	defer keep.Close()
	var mu sync.Mutex
	var last holdState
	set := func(v any) { mu.Lock(); last = v.(holdState); mu.Unlock() }
	get := func() holdState { mu.Lock(); defer mu.Unlock(); return last }
	h := &holder{srv: servers{tcp: []string{fakeTCP(t, "127.0.0.2", plus(1)), fakeTCP(t, "127.0.0.3", plus(2))}}, proto: "tcp", port: freePort(t),
		keepalive: []string{strings.TrimPrefix(keep.URL, "http://")}, tick: time.Millisecond, remap: time.Minute, save: set}
	if err := h.run(); err != errDependent || get().State != "impossible" {
		t.Errorf("%v %+v", err, get())
	}
	h = &holder{srv: servers{udp: []string{fakeUDP(t, "127.0.0.2", false, plus(1)), fakeUDP(t, "127.0.0.3", false, plus(1))}}, proto: "udp", port: freePort(t),
		tick: 50 * time.Millisecond, save: set}
	go func() { _ = h.run() }()
	time.Sleep(300 * time.Millisecond)
	if g := get(); g.State != "unverified" || g.Public == "" {
		t.Errorf("udp %+v", g)
	}
}

func TestParseGarbage(t *testing.T) {
	req, id := stunRequest(0)
	ok := answer(req, "203.0.113.9", 5, "")
	for n := 0; n < len(ok); n++ {
		_, _ = parseReply(ok[:n], id)
		m := append([]byte{}, ok...)
		m[n] ^= 0xff
		_, _ = parseReply(m, id)
	}
}
