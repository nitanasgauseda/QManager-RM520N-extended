package cgnat

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"strconv"
	"syscall"
	"time"
)

// Minimal STUN client (RFC 5389, and the RFC 5780 attributes used to learn how a NAT filters).

const (
	stunCookie  = 0x2112A442
	soReusePort = 0xf // SO_REUSEPORT on Linux; not in package syscall for every architecture
	changeIP    = 0x04
	changePort  = 0x02
)

type stunReply struct {
	mapped netAddr
	other  netAddr // the server's second address, zero when it has none
}

type netAddr struct {
	IP   string
	Port int
}

func (a netAddr) String() string { return net.JoinHostPort(a.IP, strconv.Itoa(a.Port)) }

func stunRequest(change byte) ([]byte, []byte) {
	id := make([]byte, 12)
	_, _ = rand.Read(id)
	msg := make([]byte, 20, 28)
	binary.BigEndian.PutUint16(msg[0:], 1)
	binary.BigEndian.PutUint32(msg[4:], stunCookie)
	copy(msg[8:], id)
	if change != 0 {
		binary.BigEndian.PutUint16(msg[2:], 8)
		msg = append(msg, 0, 3, 0, 4, 0, 0, 0, change)
	}
	return msg, id
}

func parseAddr(v []byte, xor bool) (netAddr, bool) {
	if len(v) < 8 || v[1] != 1 {
		return netAddr{}, false
	}
	port := binary.BigEndian.Uint16(v[2:])
	ip := binary.BigEndian.Uint32(v[4:])
	if xor {
		port ^= stunCookie >> 16
		ip ^= stunCookie
	}
	b := make(net.IP, 4)
	binary.BigEndian.PutUint32(b, ip)
	return netAddr{b.String(), int(port)}, port != 0 && ip != 0
}

func parseReply(msg, id []byte) (stunReply, error) {
	var r stunReply
	if len(msg) < 20 || binary.BigEndian.Uint16(msg) != 0x0101 || string(msg[8:20]) != string(id) {
		return r, errors.New("not an answer to this request")
	}
	n := int(binary.BigEndian.Uint16(msg[2:]))
	if 20+n > len(msg) {
		return r, errors.New("short answer")
	}
	var plain netAddr
	for b := msg[20 : 20+n]; len(b) >= 4; {
		typ, l := binary.BigEndian.Uint16(b), int(binary.BigEndian.Uint16(b[2:]))
		if 4+l > len(b) {
			break
		}
		v := b[4 : 4+l]
		switch typ {
		case 0x0020:
			if a, ok := parseAddr(v, true); ok {
				r.mapped = a
			}
		case 0x0001:
			plain, _ = parseAddr(v, false)
		case 0x802c, 0x0005: // OTHER-ADDRESS, CHANGED-ADDRESS
			if a, ok := parseAddr(v, false); ok {
				r.other = a
			}
		}
		step := 4 + (l+3)&^3
		if step > len(b) {
			break
		}
		b = b[step:]
	}
	if r.mapped.Port == 0 {
		r.mapped = plain
	}
	if r.mapped.Port == 0 {
		return r, errors.New("no mapped address")
	}
	return r, nil
}

// reuse lets the listener, the keepalive and the STUN connection share one local port.
func reuse(_, _ string, c syscall.RawConn) error {
	var e error
	err := c.Control(func(fd uintptr) {
		if e = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_REUSEADDR, 1); e == nil {
			e = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, soReusePort, 1)
		}
	})
	if err != nil {
		return err
	}
	return e
}

func dialFrom(port int, addr string, timeout time.Duration) (net.Conn, error) {
	d := net.Dialer{Timeout: timeout, LocalAddr: &net.TCPAddr{Port: port}, Control: reuse, KeepAlive: -1}
	return d.Dial("tcp4", addr)
}

func listenUDP(port int) (*net.UDPConn, error) {
	lc := net.ListenConfig{Control: reuse}
	pc, err := lc.ListenPacket(context.Background(), "udp4", ":"+strconv.Itoa(port))
	if err != nil {
		return nil, err
	}
	return pc.(*net.UDPConn), nil
}

// stunTCP asks over a TCP connection from the given local port (0 = any); it returns the port used.
func stunTCP(port int, server string) (stunReply, int, error) {
	c, err := dialFrom(port, server, 4*time.Second)
	if err != nil {
		return stunReply{}, 0, err
	}
	defer c.Close()
	used := c.LocalAddr().(*net.TCPAddr).Port
	_ = c.SetDeadline(time.Now().Add(4 * time.Second))
	req, id := stunRequest(0)
	if _, err = c.Write(req); err != nil {
		return stunReply{}, used, err
	}
	head := make([]byte, 20)
	if _, err = io.ReadFull(c, head); err != nil {
		return stunReply{}, used, err
	}
	body := make([]byte, binary.BigEndian.Uint16(head[2:]))
	if _, err = io.ReadFull(c, body); err != nil {
		return stunReply{}, used, err
	}
	r, err := parseReply(append(head, body...), id)
	return r, used, err
}

// stunUDP asks over an open socket. With change set, the server answers from another address or port.
func stunUDP(c *net.UDPConn, to *net.UDPAddr, change byte, tries int) (stunReply, *net.UDPAddr, error) {
	buf := make([]byte, 1500)
	req, id := stunRequest(change)
	for i := 0; i < tries; i++ {
		if _, err := c.WriteToUDP(req, to); err != nil {
			return stunReply{}, nil, err
		}
		end := time.Now().Add(1500 * time.Millisecond)
		_ = c.SetReadDeadline(end)
		for {
			n, from, err := c.ReadFromUDP(buf)
			if err != nil {
				break
			}
			if r, err := parseReply(buf[:n], id); err == nil {
				return r, from, nil
			}
		}
	}
	return stunReply{}, nil, errors.New("no answer")
}
