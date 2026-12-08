package process

// #include <netinet/in.h>
// int super_clash_socket_owner(int protocol, const void *address, int length, uint16_t port);
import "C"

import (
	"net/netip"
	"os"
	"strconv"
	"strings"
	"unsafe"

	"golang.org/x/sys/unix"
)

// macOS 27 restricts the non-root PCB table to the caller's own sockets.
var useSocketOwner = func() bool {
	release, _ := unix.Sysctl("kern.osrelease")
	major, _, _ := strings.Cut(release, ".")
	version, _ := strconv.Atoi(major)
	return version >= 27 && os.Geteuid() != 0
}()

func findProcessBySocketOwner(network string, ip netip.Addr, port int) (uint32, string, error) {
	if !useSocketOwner || !ip.IsValid() {
		return 0, "", ErrNotFound
	}
	protocol := C.int(C.IPPROTO_TCP)
	if network == UDP {
		protocol = C.IPPROTO_UDP
	}
	address := ip.Unmap().AsSlice()
	pid := C.super_clash_socket_owner(protocol, unsafe.Pointer(&address[0]), C.int(len(address)), C.uint16_t(port))
	if pid == 0 {
		return 0, "", ErrNotFound
	}
	path, err := getExecPathFromPID(uint32(pid))
	return 0, path, err
}
