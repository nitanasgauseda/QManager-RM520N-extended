// qmanager_cgnat_bin measures the carrier's NAT and, when it allows it, keeps one port open through it.
//
//	test -state FILE [-passthrough]
//	hold -state FILE -proto tcp|udp -port N [-target IP:PORT]
//
// Started as root by /usr/bin/qmanager_cgnat; -uid/-gid drop the rights before any network use.
// See docs/reference/cgnat.md.
package cgnat

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

var background = context.Background()

// Public servers; the first ones that answer are used.
var public = servers{
	udp: []string{"stunserver2025.stunprotocol.org:3478", "stun.cloudflare.com:3478", "stun.l.google.com:19302", "stun.nextcloud.com:3478", "stun.sipnet.com:3478", "stun.sonetel.com:3478"},
	tcp: []string{"stunserver2025.stunprotocol.org:3478", "stun.nextcloud.com:443", "turn.cloudflare.com:3478", "stun.sipnet.com:3478", "stun.sonetel.com:3478", "stun.radiojar.com:3478", "stun.telnyx.com:3478"},
}

func saver(path string) func(any) {
	return func(v any) {
		b, err := json.Marshal(v)
		if err != nil {
			return
		}
		f, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".")
		if err != nil {
			return
		}
		_, err = f.Write(append(b, '\n'))
		_ = f.Chmod(0o644)
		if cerr := f.Close(); err != nil || cerr != nil || os.Rename(f.Name(), path) != nil {
			_ = os.Remove(f.Name())
		}
	}
}

func fail(msg string) {
	fmt.Fprintln(os.Stderr, msg)
	os.Exit(2)
}

// Main runs the program; helpers/main.go calls it for its name.
func Main() {
	if len(os.Args) < 2 {
		fail("usage: test|hold")
	}
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	state := fs.String("state", "", "state file")
	pass := fs.Bool("passthrough", false, "IP Passthrough is on")
	proto := fs.String("proto", "tcp", "tcp or udp")
	port := fs.Int("port", 0, "local port")
	target := fs.String("target", "", "device to forward to")
	uid := fs.Int("uid", 0, "user to run as")
	gid := fs.Int("gid", 0, "group to run as")
	_ = fs.Parse(os.Args[2:])
	if *state == "" {
		fail("-state is needed")
	}
	if os.Getuid() == 0 {
		if *uid <= 0 || *gid <= 0 {
			fail("refusing to run as root")
		}
		if syscall.Setgroups([]int{}) != nil || syscall.Setgid(*gid) != nil || syscall.Setuid(*uid) != nil {
			fail("could not drop root")
		}
	}
	save := saver(*state)
	switch os.Args[1] {
	case "test":
		if runTest(public, *pass, []int{20, 40, 60, 90, 120, 180}, save).State != "done" {
			os.Exit(1)
		}
	case "hold":
		if *port < 1024 || *port > 65535 || (*proto != "tcp" && *proto != "udp") {
			fail("bad port or protocol")
		}
		if *target != "" {
			host, p, err := net.SplitHostPort(*target)
			ip := net.ParseIP(host)
			n, perr := strconv.Atoi(p)
			if err != nil || perr != nil || n < 1 || n > 65535 || ip == nil || !ip.IsPrivate() || isOwn(host) || *proto != "tcp" {
				fail("bad target")
			}
		}
		h := &holder{
			srv: public, proto: *proto, port: *port, target: *target, save: save,
			keepalive: []string{"www.google.com:80", "www.cloudflare.com:80", "www.microsoft.com:80"},
			checks:    []string{"http://ifconfig.co/port/", "http://portcheck.transmissionbt.com/"},
			tick:      20 * time.Second, remap: 5 * time.Minute,
		}
		if err := h.run(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(3)
		}
	default:
		fail("usage: test|hold")
	}
}
