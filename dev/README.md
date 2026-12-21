# Plugin dev kit

Pi Roam plugins need Node 26 and, while `@earendil-works/p4` is not on npm, a local release built from a checkout of
`earendil-works/pi`. If the machine you edit on has both, run the commands below directly. If not, keep them on a
development machine and run everything through `dev/vm-run.sh '<command>'`: it copies this repository there and runs the
command in the copy. `dev/vm-pull.sh <path>` copies a file or folder back (not `node_modules`). Copy
`dev/local.env.example` to `dev/local.env` and set how to reach that machine.

`vm-run.sh` copies, it does not delete: after removing a file here, remove it remotely too.

The paths below assume the development user is `pi`, with the checkout at `/home/pi/pi-src` and work folders under
`/home/pi/dev`. `package.json` in each plugin points at the release's tarballs by absolute path; change both together.

Never develop against a Pi you use: no `apply` or `plugin install` on the `default` Pi, nothing under `~/.config/pi`,
and no builds inside the checkout a running Pi is started from.

## 1. Build the local p4 release (once per p4 version)

p4 is not on npm. The release script needs the published `pi-env` daemons in `packages/env/bin` and rebuilds the
workspace packages, so it runs in a copy of the checkout, never in `/home/pi/pi-src`.

```sh
dev/vm-run.sh 'cp -a /home/pi/pi-src /home/pi/dev/pi-rel'
dev/vm-run.sh 'mkdir -p /home/pi/dev/pi-env-pkg && cd /home/pi/dev/pi-env-pkg && npm pack @earendil-works/pi-env@1.10.0 && tar xzf earendil-works-pi-env-1.10.0.tgz && mkdir -p /home/pi/dev/pi-rel/packages/env/bin && cp -a package/bin/. /home/pi/dev/pi-rel/packages/env/bin/'
dev/vm-run.sh 'cd /home/pi/dev/pi-rel && nice -n 10 npm run release:p4:local -- --out /home/pi/dev/p4-release --skip-test > /home/pi/dev/release.log 2>&1; tail -3 /home/pi/dev/release.log'
```

Result: `/home/pi/dev/p4-release/pi-roam` (the command) and
`/home/pi/dev/p4-release/tarballs/earendil-works-p4-1.10.0.tgz`.

## 2. Make a plugin

```sh
dev/vm-run.sh '/home/pi/dev/p4-release/pi-roam plugin new /home/pi/dev/atlas-pi-plugins/<folder> --name atlas.<name> --title "<Title>" --description "<one sentence>" --p4 /home/pi/dev/p4-release --pi atlasdev'
dev/vm-pull.sh <folder>
```

## 3. Work on a plugin

```sh
dev/vm-run.sh 'cd <folder> && npm install --ignore-scripts'   # once, and after package.json changes
dev/vm-run.sh 'cd <folder> && npm run format && npm run check && npm test && npm run test:page'
dev/vm-pull.sh <folder>                                        # keep Biome's formatting here
```

## 4. A separate Pi for an end-to-end look (optional)

```sh
PI='node --conditions=source --disable-warning=ExperimentalWarning /home/pi/pi-src/apps/p4/src/bin.ts --pi atlasdev'
dev/vm-run.sh "$PI start"                                              # background; prints its port
dev/vm-run.sh "$PI plugin install /home/pi/dev/atlas-pi-plugins/<folder> --yes"
dev/vm-run.sh "$PI stop"                                               # always, when done
```

Never use the `default` Pi for this.
