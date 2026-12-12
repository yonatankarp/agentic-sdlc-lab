# Verification: Fix: an issue's Error output is fenced twice in the ticket

| # | Time | Round | Result | Exit | Duration |
|---|---|---|---|---|---|
| 1 | 2026-12-12 12:14:53 UTC | build | failed | 1 | 0.3s |
| 2 | 2026-12-12 12:50:24 UTC | build | failed | 1 | 0.3s |
| 3 | 2026-12-12 12:50:30 UTC | after fix 1 | failed | 1 | 0.2s |
| 4 | 2026-12-12 12:50:34 UTC | after fix 2 | failed | 1 | 0.2s |
| 5 | 2026-12-12 12:50:43 UTC | after fix 3 | failed | 1 | 0.2s |
| 6 | 2026-12-12 13:58:34 UTC | build | failed | 1 | 0.3s |
| 7 | 2026-12-12 13:58:41 UTC | after fix 1 | failed | 1 | 0.2s |
| 8 | 2026-12-12 13:58:46 UTC | after fix 2 | failed | 1 | 0.2s |
| 9 | 2026-12-12 13:59:07 UTC | after fix 3 | failed | 1 | 0.2s |
| 10 | 2026-12-12 13:59:21 UTC | build | failed | 1 | 0.2s |
| 11 | 2026-12-12 13:59:26 UTC | after fix 1 | failed | 1 | 0.2s |
| 12 | 2026-12-12 13:59:31 UTC | after fix 2 | failed | 1 | 0.2s |
| 13 | 2026-12-12 13:59:37 UTC | after fix 3 | failed | 1 | 0.2s |

## Run 1

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(89586) deny(1) sysctl-read kern.iossupportversion
env(89587) deny(1) sysctl-read kern.iossupportversion
node(89587) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(89587) deny(1) system-info vfs.disk-space
node(89587) deny(1) system-info vfs.disk-space
node(89587) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(89587) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(89587) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(89587) deny(1) system-info vfs.disk-space
node(89587) deny(1) system-info net.link.addr
node(89587) deny(1) system-info net.link.addr
node(89587) deny(1) system-info vfs.disk-space
sh(89615) deny(1) sysctl-read kern.iossupportversion
bash(89615) deny(1) sysctl-read kern.iossupportversion
env(89615) deny(1) sysctl-read kern.iossupportversion
node(89615) deny(1) sysctl-read kern.iossupportversion
tsc(89615) deny(1) sysctl-read kern.iossupportversion
tsc(89615) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 2

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(72316) deny(1) sysctl-read kern.iossupportversion
env(72317) deny(1) sysctl-read kern.iossupportversion
node(72317) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(72317) deny(1) system-info vfs.disk-space
node(72317) deny(1) system-info vfs.disk-space
node(72317) deny(1) system-info vfs.disk-space
node(72317) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(72317) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(72317) deny(1) system-info vfs.disk-space
node(72317) deny(1) system-info net.link.addr
node(72317) deny(1) system-info net.link.addr
node(72317) deny(1) system-info vfs.disk-space
sh(72345) deny(1) sysctl-read kern.iossupportversion
bash(72345) deny(1) sysctl-read kern.iossupportversion
env(72345) deny(1) sysctl-read kern.iossupportversion
node(72345) deny(1) sysctl-read kern.iossupportversion
tsc(72345) deny(1) sysctl-read kern.iossupportversion
tsc(72345) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 3

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(72559) deny(1) sysctl-read kern.iossupportversion
env(72560) deny(1) sysctl-read kern.iossupportversion
node(72560) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(72560) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(72560) deny(1) system-info vfs.disk-space
node(72560) deny(1) system-info vfs.disk-space
node(72560) deny(1) system-info vfs.disk-space
node(72560) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(72560) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(72560) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(72560) deny(1) system-info vfs.disk-space
node(72560) deny(1) system-info net.link.addr
node(72560) deny(1) system-info net.link.addr
node(72560) deny(1) system-info vfs.disk-space
sh(72588) deny(1) sysctl-read kern.iossupportversion
bash(72588) deny(1) sysctl-read kern.iossupportversion
env(72588) deny(1) sysctl-read kern.iossupportversion
node(72588) deny(1) sysctl-read kern.iossupportversion
tsc(72588) deny(1) sysctl-read kern.iossupportversion
tsc(72588) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 4

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(72794) deny(1) sysctl-read kern.iossupportversion
env(72795) deny(1) sysctl-read kern.iossupportversion
node(72795) deny(1) sysctl-read kern.iossupportversion
node(72795) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(72795) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(72795) deny(1) system-info vfs.disk-space
node(72795) deny(1) system-info vfs.disk-space
node(72795) deny(1) system-info vfs.disk-space
node(72795) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(72795) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(72795) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(72795) deny(1) system-info vfs.disk-space
node(72795) deny(1) system-info net.link.addr
node(72795) deny(1) system-info net.link.addr
node(72795) deny(1) system-info vfs.disk-space
sh(72823) deny(1) sysctl-read kern.iossupportversion
bash(72823) deny(1) sysctl-read kern.iossupportversion
env(72823) deny(1) sysctl-read kern.iossupportversion
node(72823) deny(1) sysctl-read kern.iossupportversion
tsc(72823) deny(1) sysctl-read kern.iossupportversion
tsc(72823) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 5

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(73193) deny(1) sysctl-read kern.iossupportversion
env(73194) deny(1) sysctl-read kern.iossupportversion
node(73194) deny(1) sysctl-read kern.iossupportversion
node(73194) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(73194) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(73194) deny(1) system-info vfs.disk-space
node(73194) deny(1) system-info vfs.disk-space
node(73194) deny(1) system-info vfs.disk-space
node(73194) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(73194) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(73194) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(73194) deny(1) system-info vfs.disk-space
node(73194) deny(1) system-info net.link.addr
node(73194) deny(1) system-info net.link.addr
node(73194) deny(1) system-info vfs.disk-space
sh(73222) deny(1) sysctl-read kern.iossupportversion
bash(73222) deny(1) sysctl-read kern.iossupportversion
env(73222) deny(1) sysctl-read kern.iossupportversion
node(73222) deny(1) sysctl-read kern.iossupportversion
tsc(73222) deny(1) sysctl-read kern.iossupportversion
tsc(73222) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 6

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(30733) deny(1) sysctl-read kern.iossupportversion
env(30734) deny(1) sysctl-read kern.iossupportversion
node(30734) deny(1) sysctl-read kern.iossupportversion
node(30734) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(30734) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(30734) deny(1) system-info vfs.disk-space
node(30734) deny(1) system-info vfs.disk-space
node(30734) deny(1) system-info vfs.disk-space
node(30734) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(30734) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(30734) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(30734) deny(1) system-info vfs.disk-space
node(30734) deny(1) system-info net.link.addr
node(30734) deny(1) system-info net.link.addr
node(30734) deny(1) system-info vfs.disk-space
sh(30762) deny(1) sysctl-read kern.iossupportversion
bash(30762) deny(1) sysctl-read kern.iossupportversion
env(30762) deny(1) sysctl-read kern.iossupportversion
node(30762) deny(1) sysctl-read kern.iossupportversion
tsc(30762) deny(1) sysctl-read kern.iossupportversion
tsc(30762) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 7

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(31137) deny(1) sysctl-read kern.iossupportversion
env(31138) deny(1) sysctl-read kern.iossupportversion
node(31138) deny(1) sysctl-read kern.iossupportversion
node(31138) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31138) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31138) deny(1) system-info vfs.disk-space
node(31138) deny(1) system-info vfs.disk-space
node(31138) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(31138) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(31138) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(31138) deny(1) system-info vfs.disk-space
node(31138) deny(1) system-info net.link.addr
node(31138) deny(1) system-info net.link.addr
node(31138) deny(1) system-info vfs.disk-space
sh(31172) deny(1) sysctl-read kern.iossupportversion
bash(31172) deny(1) sysctl-read kern.iossupportversion
env(31172) deny(1) sysctl-read kern.iossupportversion
node(31172) deny(1) sysctl-read kern.iossupportversion
tsc(31172) deny(1) sysctl-read kern.iossupportversion
tsc(31172) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 8

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(31355) deny(1) sysctl-read kern.iossupportversion
env(31356) deny(1) sysctl-read kern.iossupportversion
node(31356) deny(1) sysctl-read kern.iossupportversion
node(31356) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31356) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31356) deny(1) system-info vfs.disk-space
node(31356) deny(1) system-info vfs.disk-space
node(31356) deny(1) system-info vfs.disk-space
node(31356) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(31356) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(31356) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(31356) deny(1) system-info vfs.disk-space
node(31356) deny(1) system-info net.link.addr
node(31356) deny(1) system-info net.link.addr
node(31356) deny(1) system-info vfs.disk-space
sh(31384) deny(1) sysctl-read kern.iossupportversion
bash(31384) deny(1) sysctl-read kern.iossupportversion
env(31384) deny(1) sysctl-read kern.iossupportversion
node(31384) deny(1) sysctl-read kern.iossupportversion
tsc(31384) deny(1) sysctl-read kern.iossupportversion
tsc(31384) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 9

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(31854) deny(1) sysctl-read kern.iossupportversion
env(31855) deny(1) sysctl-read kern.iossupportversion
node(31855) deny(1) sysctl-read kern.iossupportversion
node(31855) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31855) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(31855) deny(1) system-info vfs.disk-space
node(31855) deny(1) system-info vfs.disk-space
node(31855) deny(1) system-info vfs.disk-space
node(31855) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(31855) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(31855) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(31855) deny(1) system-info vfs.disk-space
node(31855) deny(1) system-info net.link.addr
node(31855) deny(1) system-info net.link.addr
node(31855) deny(1) system-info vfs.disk-space
sh(31884) deny(1) sysctl-read kern.iossupportversion
bash(31884) deny(1) sysctl-read kern.iossupportversion
env(31884) deny(1) sysctl-read kern.iossupportversion
node(31884) deny(1) sysctl-read kern.iossupportversion
tsc(31884) deny(1) sysctl-read kern.iossupportversion
tsc(31884) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 10

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(32388) deny(1) sysctl-read kern.iossupportversion
env(32389) deny(1) sysctl-read kern.iossupportversion
node(32389) deny(1) sysctl-read kern.iossupportversion
node(32389) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(32389) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(32389) deny(1) system-info vfs.disk-space
node(32389) deny(1) system-info vfs.disk-space
node(32389) deny(1) system-info vfs.disk-space
node(32389) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(32389) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(32389) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(32389) deny(1) system-info vfs.disk-space
node(32389) deny(1) system-info net.link.addr
node(32389) deny(1) system-info net.link.addr
node(32389) deny(1) system-info vfs.disk-space
sh(32417) deny(1) sysctl-read kern.iossupportversion
bash(32417) deny(1) sysctl-read kern.iossupportversion
env(32417) deny(1) sysctl-read kern.iossupportversion
node(32417) deny(1) sysctl-read kern.iossupportversion
tsc(32417) deny(1) sysctl-read kern.iossupportversion
tsc(32417) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 11

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(32616) deny(1) sysctl-read kern.iossupportversion
env(32617) deny(1) sysctl-read kern.iossupportversion
node(32617) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(32617) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(32617) deny(1) system-info vfs.disk-space
node(32617) deny(1) system-info vfs.disk-space
node(32617) deny(1) system-info vfs.disk-space
node(32617) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(32617) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(32617) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(32617) deny(1) system-info vfs.disk-space
node(32617) deny(1) system-info net.link.addr
node(32617) deny(1) system-info net.link.addr
node(32617) deny(1) system-info vfs.disk-space
sh(32646) deny(1) sysctl-read kern.iossupportversion
bash(32646) deny(1) sysctl-read kern.iossupportversion
env(32646) deny(1) sysctl-read kern.iossupportversion
node(32646) deny(1) sysctl-read kern.iossupportversion
tsc(32646) deny(1) sysctl-read kern.iossupportversion
tsc(32646) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 12

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(32858) deny(1) sysctl-read kern.iossupportversion
env(32859) deny(1) sysctl-read kern.iossupportversion
node(32859) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(32859) deny(1) system-info vfs.disk-space
node(32859) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(32859) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(32859) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(32859) deny(1) system-info vfs.disk-space
node(32859) deny(1) system-info net.link.addr
node(32859) deny(1) system-info net.link.addr
node(32859) deny(1) system-info vfs.disk-space
sh(32888) deny(1) sysctl-read kern.iossupportversion
bash(32888) deny(1) sysctl-read kern.iossupportversion
env(32888) deny(1) sysctl-read kern.iossupportversion
node(32888) deny(1) sysctl-read kern.iossupportversion
tsc(32888) deny(1) sysctl-read kern.iossupportversion
tsc(32888) deny(1) system-info vfs.disk-space
</sandbox_violations>
```

## Run 13

Command: `npm run check && npm test`

End of the output:

```

> agentic-sdlc-lab@0.1.0 check
> tsc

error TS2688: Cannot find type definition file for 'node'.
  The file is in the program because:
    Entry point of type library 'node' specified in compilerOptions

<sandbox_violations>
bash(33214) deny(1) sysctl-read kern.iossupportversion
env(33215) deny(1) sysctl-read kern.iossupportversion
node(33215) deny(1) sysctl-read kern.iossupportversion
node(33215) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(33215) deny(1) file-read-data /Users/yonatankarp-rudin/.CFUserTextEncoding
node(33215) deny(1) system-info vfs.disk-space
node(33215) deny(1) system-info vfs.disk-space
node(33215) deny(1) system-info vfs.disk-space
node(33215) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/ByHost/.GlobalPreferences.773C0F8D-E125-5CC8-875D-F0BB99B08519.plist
node(33215) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences.plist
node(33215) deny(1) file-read-data /Users/yonatankarp-rudin/Library/Preferences/.GlobalPreferences_m.plist
node(33215) deny(1) system-info vfs.disk-space
node(33215) deny(1) system-info net.link.addr
node(33215) deny(1) system-info net.link.addr
node(33215) deny(1) system-info vfs.disk-space
sh(33243) deny(1) sysctl-read kern.iossupportversion
bash(33243) deny(1) sysctl-read kern.iossupportversion
env(33243) deny(1) sysctl-read kern.iossupportversion
node(33243) deny(1) sysctl-read kern.iossupportversion
tsc(33243) deny(1) sysctl-read kern.iossupportversion
tsc(33243) deny(1) system-info vfs.disk-space
</sandbox_violations>
```
