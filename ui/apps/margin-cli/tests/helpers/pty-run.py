# Runs a command on a pseudo-terminal the way a shell's foreground job runs: the command is in a process group of its own (not the terminal's session leader), so a
# signal sent to its pid reaches that process ONLY, and its death does not hang up the terminal for the processes it started. Prints the command's pid, then keeps
# reading the terminal (a full terminal would stop the command's output) until it is killed. Usage: pty-run.py <command> [args...]
import os, pty, signal, sys

pid_read, pid_write = os.pipe()
leader, master = pty.fork()

if leader == 0:
    job = os.fork()

    if job == 0:
        os.setpgid(0, 0)
        signal.signal(signal.SIGTTOU, signal.SIG_IGN)
        os.tcsetpgrp(0, os.getpid())
        os.write(pid_write, str(os.getpid()).encode())
        os.execvp(sys.argv[1], sys.argv[1:])

    os.waitpid(job, 0)
    signal.pause()
    os._exit(0)

os.close(pid_write)
print(os.read(pid_read, 32).decode(), flush=True)

while True:
    try:
        if not os.read(master, 65536):
            break
    except OSError:
        break
