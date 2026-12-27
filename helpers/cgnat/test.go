package cgnat

import (
	"net"
	"sync"
	"time"
)

type servers struct {
	udp, tcp []string
}

type testResult struct {
	State     string `json:"state"` // running, done, error
	Step      string `json:"step"`  // udp, tcp, filter, lifetime
	StartedAt int64  `json:"started_at"`
	Error     string `json:"error,omitempty"`
	PublicIP  string `json:"public_ip"`
	// independent: one public port for every destination; dependent: a new one per destination.
	MappingUDP string `json:"mapping_udp"`
	MappingTCP string `json:"mapping_tcp"`
	PortKept   bool   `json:"port_kept"`
	// open: anyone may answer; address: only a contacted host; port: only the contacted host and port.
	Filtering string `json:"filtering"`
	// Longest silence, in seconds, after which the mapping was still there; LifetimeLimit is the longest tried.
	Lifetime      int    `json:"lifetime_s"`
	LifetimeLimit int    `json:"lifetime_limit_s"`
	Verdict       string `json:"verdict"` // public, maybe, unlikely, no
}

func resolveUDP(list []string) []*net.UDPAddr {
	var out []*net.UDPAddr
	seen := map[string]bool{}
	for _, s := range list {
		a, err := net.ResolveUDPAddr("udp4", s)
		if err == nil && !seen[a.IP.String()] {
			seen[a.IP.String()] = true
			out = append(out, a)
		}
	}
	return out
}

// mapping compares the public addresses two different servers saw for one local port.
func mapping(got []netAddr) string {
	if len(got) < 2 {
		return "unknown"
	}
	for _, a := range got[1:] {
		if a != got[0] {
			return "dependent"
		}
	}
	return "independent"
}

// mapUDP also returns a server that answered and one that has a second address.
func mapUDP(c *net.UDPConn, addrs []*net.UDPAddr) (got []netAddr, answered, second *net.UDPAddr) {
	for _, a := range addrs {
		r, _, err := stunUDP(c, a, 0, 2)
		if err != nil {
			continue
		}
		got = append(got, r.mapped)
		if answered == nil {
			answered = a
		}
		if second == nil && r.other.Port != 0 && r.other.IP != a.IP.String() && !net.ParseIP(r.other.IP).IsPrivate() {
			second = a
		}
		if len(got) >= 3 {
			break
		}
	}
	return got, answered, second
}

func mapTCP(port int, list []string) (got []netAddr, used int) {
	used = port
	seen := map[string]bool{}
	for _, s := range list {
		a, err := net.ResolveTCPAddr("tcp4", s)
		if err != nil || seen[a.IP.String()] {
			continue
		}
		r, p, err := stunTCP(used, a.String())
		if err != nil {
			continue
		}
		seen[a.IP.String()] = true
		used = p
		got = append(got, r.mapped)
		if len(got) == 2 {
			break
		}
	}
	return got, used
}

// filtering uses a fresh socket, so nothing but the first server has been contacted from it.
func filtering(server *net.UDPAddr, passthrough bool) string {
	c, err := listenUDP(0)
	if err != nil {
		return "unknown"
	}
	defer c.Close()
	if _, _, err = stunUDP(c, server, 0, 2); err != nil {
		return "unknown"
	}
	if _, from, err := stunUDP(c, server, changeIP|changePort, 2); err == nil && !from.IP.Equal(server.IP) {
		return "open"
	}
	if passthrough {
		// The modem hands anything it did not ask for to the router, so silence proves nothing.
		return "unknown"
	}
	if _, from, err := stunUDP(c, server, changePort, 2); err == nil && from.Port != server.Port {
		return "address"
	}
	return "port"
}

// lifetime opens one mapping per delay and looks again after that much silence. When a NAT gives the
// same port back to a new mapping the loss cannot be seen, so a kept port makes the result unknown.
func lifetime(server *net.UDPAddr, delays []int) int {
	best := make([]bool, len(delays))
	var wg sync.WaitGroup
	for i, d := range delays {
		c, err := listenUDP(0)
		if err != nil {
			continue
		}
		wg.Add(1)
		go func(i, d int, c *net.UDPConn) {
			defer wg.Done()
			defer c.Close()
			a, _, err := stunUDP(c, server, 0, 2)
			if err != nil {
				return
			}
			time.Sleep(time.Duration(d) * time.Second)
			b, _, err := stunUDP(c, server, 0, 2)
			best[i] = err == nil && a.mapped == b.mapped
		}(i, d, c)
	}
	wg.Wait()
	n := 0
	for i, d := range delays {
		if !best[i] {
			break
		}
		n = d
	}
	return n
}

func verdict(r testResult, ownIP bool) string {
	switch {
	case ownIP:
		return "public"
	case r.MappingTCP == "independent" || r.MappingUDP == "independent":
		if r.Filtering == "address" || r.Filtering == "port" {
			return "unlikely"
		}
		return "maybe"
	case r.MappingTCP == "dependent" || r.MappingUDP == "dependent":
		return "no"
	}
	return ""
}

func isOwn(ip string) bool {
	list, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, a := range list {
		if n, ok := a.(*net.IPNet); ok && n.IP.String() == ip {
			return true
		}
	}
	return false
}

func runTest(srv servers, passthrough bool, delays []int, save func(any)) testResult {
	r := testResult{State: "running", Step: "udp", StartedAt: time.Now().Unix(), MappingUDP: "unknown", MappingTCP: "unknown", Filtering: "unknown"}
	save(r)
	c, err := listenUDP(0)
	if err != nil {
		r.State, r.Error = "error", "socket"
		save(r)
		return r
	}
	local := c.LocalAddr().(*net.UDPAddr).Port
	got, answered, second := mapUDP(c, resolveUDP(srv.udp))
	c.Close()
	r.MappingUDP = mapping(got)
	if len(got) > 0 {
		r.PublicIP, r.PortKept = got[0].IP, got[0].Port == local
	}
	r.Step = "tcp"
	save(r)
	gotTCP, _ := mapTCP(0, srv.tcp)
	r.MappingTCP = mapping(gotTCP)
	if r.PublicIP == "" && len(gotTCP) > 0 {
		r.PublicIP = gotTCP[0].IP
	}
	if r.PublicIP == "" {
		r.State, r.Error = "error", "no_server"
		save(r)
		return r
	}
	own := isOwn(r.PublicIP)
	if !own {
		r.Step = "filter"
		save(r)
		if second != nil {
			r.Filtering = filtering(second, passthrough)
		}
		if len(got) > 0 && !r.PortKept && len(delays) > 0 {
			r.Step = "lifetime"
			r.LifetimeLimit = delays[len(delays)-1]
			save(r)
			r.Lifetime = lifetime(answered, delays)
		}
	}
	r.State, r.Step, r.Verdict = "done", "", verdict(r, own)
	if r.Verdict == "" {
		r.State, r.Error = "error", "no_server"
	}
	save(r)
	return r
}
