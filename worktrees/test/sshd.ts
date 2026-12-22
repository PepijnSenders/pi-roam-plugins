// An SSH host for the real-server tests: an sshd of the test's own, run as the test's user on a free loopback port, with
// its own host key, client key, `authorized_keys` and home, all in the test's temporary folder. Nothing of the machine's
// own sshd or of `~/.ssh` is changed.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { join } from "node:path";

const SSHD = "/usr/sbin/sshd";

/** Why no SSH host can be had here; `false`: it can. */
export const NO_SSHD: string | false = existsSync(SSHD) ? false : `no ${SSHD} on this machine`;

/** A test's SSH host: where it is, how it is trusted and signed in to, and its connections broken and allowed again. */
export type Sshd = {
	readonly port: number;
	/** The host's key as a known-hosts line has it after the host. */
	readonly hostKey: string;
	readonly identityFile: string;
	/** Listens. */
	up(): Promise<void>;
	/** Stops listening and breaks every connection to this host, as a network that fails. */
	down(): void;
};

/** Whether something listens on `port`. */
function listens(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(port, "127.0.0.1", () => resolve(true));
		socket.once("error", () => resolve(false)).once("close", () => resolve(false));
		socket.unref();
		setTimeout(() => socket.destroy(), 200);
	});
}

/** A free port on the loopback. */
function freePort(): Promise<number> {
	return new Promise((resolve) => {
		const server = createServer().listen(0, "127.0.0.1", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

/** What `ps` says of process `pid`'s field `field`. */
const ps = (pid: string, field: string) =>
	spawnSync("ps", ["-o", `${field}=`, "-p", pid], { encoding: "utf8" }).stdout.trim();

/** An SSH host with its files in new folder `dir`, commands there run with `path` as their PATH; listening. */
export async function startSshd(dir: string, path: string): Promise<Sshd> {
	const home = join(dir, "home");
	await mkdir(home, { recursive: true });
	for (const name of ["host_key", "client_key"])
		execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", join(dir, name)]);
	await copyFile(join(dir, "client_key.pub"), join(dir, "authorized_keys"));
	const port = await freePort();
	const config = join(dir, "sshd_config");
	const pidFile = join(dir, "sshd.pid");
	await writeFile(
		config,
		[
			`Port ${port}`,
			"ListenAddress 127.0.0.1",
			`HostKey ${join(dir, "host_key")}`,
			`AuthorizedKeysFile ${join(dir, "authorized_keys")}`,
			`PidFile ${pidFile}`,
			"PasswordAuthentication no",
			"KbdInteractiveAuthentication no",
			"StrictModes no",
			`SetEnv HOME=${home} PATH=${path}`,
			"",
		].join("\n"),
	);
	const host: Sshd = {
		port,
		hostKey: readFileSync(join(dir, "host_key.pub"), "utf8").split(" ").slice(0, 2).join(" "),
		identityFile: join(dir, "client_key"),
		up: async () => {
			execFileSync(SSHD, ["-f", config, "-E", join(dir, "sshd.log")]);
			while (!(await listens(port))) await new Promise((resolve) => setTimeout(resolve, 50));
		},
		down: () => {
			if (existsSync(pidFile)) process.kill(Number(readFileSync(pidFile, "utf8")));
			// The sshd processes right above Pi's daemon in this host's own home: no other sshd's.
			const daemons = spawnSync("pgrep", ["-f", `^${home}/`], { encoding: "utf8" }).stdout.split("\n");
			for (const daemon of daemons.filter((pid) => pid !== "")) {
				const parent = ps(daemon, "ppid");
				if (ps(parent, "comm").includes("sshd")) process.kill(Number(parent), "SIGKILL");
			}
		},
	};
	await host.up();
	return host;
}
