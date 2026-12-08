#include <libproc.h>
#include <netinet/in.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum socket_match { NO_MATCH, WILDCARD_MATCH, EXACT_MATCH };

static enum socket_match match_socket(const struct socket_info *socket, int protocol,
                                      const void *address, int length, uint16_t port) {
    if (socket->soi_protocol != protocol) return NO_MATCH;

    const struct in_sockinfo *ip;
    if (protocol == IPPROTO_TCP && socket->soi_kind == SOCKINFO_TCP &&
        socket->soi_proto.pri_tcp.tcpsi_state >= TSI_S_ESTABLISHED) {
        ip = &socket->soi_proto.pri_tcp.tcpsi_ini;
    } else if (protocol == IPPROTO_UDP && socket->soi_kind == SOCKINFO_IN) {
        ip = &socket->soi_proto.pri_in;
    } else {
        return NO_MATCH;
    }
    if (ntohs((uint16_t)ip->insi_lport) != port) return NO_MATCH;

    const void *local;
    if (length == 4 && (ip->insi_vflag & INI_IPV4)) {
        local = &ip->insi_laddr.ina_46.i46a_addr4;
    } else if (length == 16 && (ip->insi_vflag & INI_IPV6)) {
        local = &ip->insi_laddr.ina_6;
    } else {
        return NO_MATCH;
    }
    if (memcmp(local, address, length) == 0) return EXACT_MATCH;

    const unsigned char zero[16] = {0};
    return protocol == IPPROTO_UDP && memcmp(local, zero, length) == 0 ? WILDCARD_MATCH : NO_MATCH;
}

static enum socket_match scan_process(pid_t pid, int protocol, const void *address,
                                      int length, uint16_t port) {
    int bytes = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0);
    if (bytes <= 0) return NO_MATCH;
    struct proc_fdinfo *fds = malloc(bytes);
    if (fds == NULL) return NO_MATCH;

    bytes = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fds, bytes);
    enum socket_match best = NO_MATCH;
    for (int i = 0; i < bytes / (int)sizeof(*fds); i++) {
        if (fds[i].proc_fdtype != PROX_FDTYPE_SOCKET) continue;
        struct socket_fdinfo result;
        if (proc_pidfdinfo(pid, fds[i].proc_fd, PROC_PIDFDSOCKETINFO, &result, sizeof(result)) != sizeof(result)) {
            continue;
        }
        enum socket_match match = match_socket(&result.psi, protocol, address, length, port);
        if (match > best) best = match;
        if (best == EXACT_MATCH) break;
    }
    free(fds);
    return best;
}

int super_clash_socket_owner(int protocol, const void *address, int length, uint16_t port) {
    static _Atomic(pid_t) recent_owner;
    pid_t recent = atomic_load(&recent_owner);
    if (recent != 0 && scan_process(recent, protocol, address, length, port) == EXACT_MATCH) return recent;

    int bytes = proc_listpids(PROC_UID_ONLY, geteuid(), NULL, 0);
    if (bytes <= 0) return 0;
    pid_t *pids = malloc(bytes);
    if (pids == NULL) return 0;

    bytes = proc_listpids(PROC_UID_ONLY, geteuid(), pids, bytes);
    pid_t self = getpid(), owner = 0, wildcard = 0;
    for (int i = 0; i < bytes / (int)sizeof(*pids); i++) {
        pid_t pid = pids[i];
        if (pid <= 0 || pid == self) continue;
        switch (scan_process(pid, protocol, address, length, port)) {
            case EXACT_MATCH:
                owner = pid;
                break;
            case WILDCARD_MATCH:
                wildcard = wildcard == 0 ? pid : -1;
                break;
            default:
                break;
        }
        if (owner != 0) break;
    }
    free(pids);
    if (owner == 0 && wildcard > 0) owner = wildcard;
    if (owner != 0) atomic_store(&recent_owner, owner);
    return owner;
}
