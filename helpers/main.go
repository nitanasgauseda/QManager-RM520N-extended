// qmanager_helpers — QManager's Go programs in one file. Each carries the same few megabytes of Go runtime, TLS
// and HTTP code, so one binary takes about a third of the flash three did. The installer links every program's
// own name to it and the name it is started by picks the program. See docs/reference/go-helpers.md.
package main

import (
	"fmt"
	"os"
	"path/filepath"

	"qmanager-helpers/cgnat"
	"qmanager-helpers/dnsguard"
	"qmanager-helpers/esim"
)

var programs = map[string]func(){
	"qmanager_cgnat_bin": cgnat.Main,
	"qmanager_dnsguard":  dnsguard.Main,
	"qmanager_esim":      esim.Main,
}

func main() {
	if run := programs[filepath.Base(os.Args[0])]; run != nil {
		run()
		return
	}
	// The installer asks this before it switches to a new copy.
	if len(os.Args) == 2 && os.Args[1] == "check" {
		fmt.Println("ok")
		return
	}
	fmt.Fprintln(os.Stderr, "qmanager_helpers: start it as qmanager_cgnat_bin, qmanager_dnsguard or qmanager_esim")
	os.Exit(2)
}
