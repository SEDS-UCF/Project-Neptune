# Neptune Mission Control

Yamcs telemetry backend with an Open MCT dashboard.

Requires Java 17+, Python 3, and Node.js 24.14.1+.
Set `JAVA_HOME` to your JDK and make `python`, `node`, and `npm` available on `PATH`.

## Setup

Run these commands from the repository root.

```powershell
npm --prefix ./openmct ci --ignore-scripts --no-audit --no-fund
npm --prefix ./openmct run build
```

## Run

Use three separate PowerShell terminals, each at the repository root.

**Yamcs**
```powershell
.\mvnw.cmd -B compile yamcs:run
```

On macOS/Linux, use `sh ./mvnw -B compile yamcs:run` instead.

**Telemetry simulator**
```powershell
python ./simulate_gateway.py
```

Use `python3` if that is your Python command.

**Open MCT**
```powershell
node ./openmct/server.mjs
```

- [Dashboard](http://127.0.0.1:8092/)
- [Yamcs tools](http://127.0.0.1:8091/)

Recordings are stored in `data/`.

## Main files

- [openmct/neptune.mjs](openmct/neptune.mjs) — dashboard views and telemetry subscriptions.
- [openmct/neptune.css](openmct/neptune.css) — dashboard styling.
- [src/main/yamcs/mdb/neptune.xml](src/main/yamcs/mdb/neptune.xml) — telemetry packet definitions.
