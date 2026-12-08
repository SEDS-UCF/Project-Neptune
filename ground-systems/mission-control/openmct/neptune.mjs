export function missionObjects() {
  const id = key => ({namespace: 'neptune', key});
  const parameter = (stage, field) => ({namespace: 'taxonomy', key: `~neptune~${stage}~${field}`});
  const fields = [
    'altitude_above_launch_m',
    'battery_voltage_v',
    'altitude_usable',
    'battery_usable',
    'synthetic_data',
    'altitude_age_ms',
    'battery_age_ms',
    'packet_time_ms',
    'source_boot_id'
];
  const object = (key, name, type, composition, configuration = {}) => ({identifier: id(key), name, type, composition, configuration, location: 'neptune:root'});
  return {
    root: {...object('root', 'Neptune mission control', 'folder', ['overview', 'devices', 'recovery', 'events', 'engineering'].map(id)), location: 'ROOT'},
    booster: object('booster', 'Booster - latest values', 'LadTable', fields.map(field => parameter('booster', field)), {objectStyles: {}}),
    sustainer: object('sustainer', 'Sustainer - latest values', 'LadTable', fields.map(field => parameter('sustainer', field)), {objectStyles: {}}),
    altitude: object('altitude', 'Altitude - both stages', 'telemetry.plot.overlay', ['booster', 'sustainer'].map(stage => parameter(stage, 'altitude_above_launch_m'))),
    battery: object('battery', 'Battery voltage - both stages', 'telemetry.plot.overlay', ['booster', 'sustainer'].map(stage => parameter(stage, 'battery_voltage_v'))),
    ...Object.fromEntries(Object.entries(consolePages).map(([key, name]) => [key, object(key, name, 'neptune-console', [], {page: key})]))
  };
}

export function parameterLabel(identifier, domainObject) {
  const labels = {
    altitude_above_launch_m: 'altitude above launch',
    battery_voltage_v: 'battery voltage',
    altitude_usable: 'altitude usable',
    battery_usable: 'battery usable',
    synthetic_data: 'simulated data',
    altitude_age_ms: 'altitude age at assembly',
    battery_age_ms: 'battery age at assembly',
    packet_time_ms: 'source uptime',
    source_boot_id: 'startup ID'
  };
  const match = identifier.key.match(/^~neptune~(booster|sustainer)~([^~]+)$/);
  if (identifier.namespace !== 'taxonomy' || !match || !domainObject || !labels[match[2]]) return domainObject;
  const stage = match[1] === 'booster' ? 'Booster' : 'Sustainer';
  return {...domainObject, name: `${stage} ${labels[match[2]]}`};
}

const consolePages = {overview: 'Overview', devices: 'Devices', recovery: 'Recovery', events: 'Events', engineering: 'Engineering'};

const imagerySource = {url: '', format: 'image'};
const gulfView = {center: [26, -86], zoom: 6, tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'};
const devices = [
  {key: 'launch-console', name: 'Launch console', group: 'boat', route: 'Ethernet', readings: ['Supply voltage', 'Uptime', 'Key state', 'Radio status', 'Ethernet link']},
  {key: 'telemetry-gateway', name: 'Telemetry gateway', group: 'boat', route: 'Ethernet', readings: ['Receiver status', 'Packets received', 'Packets rejected', 'Logging state', 'Storage free']},
  {key: 'barge-box', name: 'Barge control box', group: 'barge', route: 'Radio / launch console / Ethernet', readings: ['Supply voltage', 'Uptime', 'Radio status', 'Umbilical status', 'Ignition controller status']},
  {key: 'booster-computer', name: 'Booster flight computer', group: 'vehicle', stage: 'booster', route: 'Flight radio / telemetry gateway / Ethernet'},
  {key: 'sustainer-computer', name: 'Sustainer flight computer', group: 'vehicle', stage: 'sustainer', route: 'Flight radio / telemetry gateway / Ethernet'},
  {key: 'power-system', name: 'Power system', group: 'vehicle', route: 'Flight computer / telemetry gateway / Ethernet', readings: ['Reporting controller', 'Supply voltage', 'Current', 'Rail status']},
  {key: 'camera', name: 'Camera', group: 'vehicle', route: 'Flight computer / telemetry gateway / Ethernet', readings: ['Reporting camera', 'Recording state', 'Last contact', 'Last frame']}
];

function setTheme(theme) {
  document.documentElement.dataset.neptuneTheme = theme;
  localStorage.setItem('neptune-theme', theme);
  const stylesheet = document.querySelector('link[data-theme]');
  const nativeTheme = theme === 'white' ? 'snow' : 'espresso';
  if (stylesheet && stylesheet.dataset.theme !== nativeTheme) {
    stylesheet.href = `/vendor/openmct/${nativeTheme}Theme.css`;
    stylesheet.dataset.theme = nativeTheme;
  }
  document.querySelectorAll('[data-theme-toggle]').forEach(button => {
    button.textContent = theme === 'white' ? 'White / Black' : 'Black / White';
    button.setAttribute('aria-label', `Switch to ${theme === 'white' ? 'black' : 'white'} theme`);
  });
}

function installConsole(openmct, objects) {
  const plotCache = new Map();
  openmct.once('destroy', () => plotCache.forEach(entry => entry.view?.destroy()));
  openmct.types.addType('neptune-console', {name: 'Neptune operator display', cssClass: 'icon-display-layout', creatable: false});
  openmct.objectViews.addProvider({
    key: 'neptune-console', name: 'Operator display', canView: object => object.type === 'neptune-console',
    view(object) {
      let root, timer, positionMap, mapResize, stopped = false, replayTimer, replayVersion = 0, replayLoading = false, replayError = false, eventVersion = 0;
      let syncMedia = () => {};
      const subscriptions = [], liveSamples = {booster: {}, sustainer: {}};
      let samples = liveSamples;
      const fields = ['altitude_above_launch_m', 'battery_voltage_v', 'data_flags', 'packet_time_ms', 'source_boot_id', ...(object.configuration.page === 'engineering' ? ['altitude_age_ms', 'battery_age_ms', 'crc32'] : [])];
      const isLive = () => openmct.time.isRealTime();
      const cursor = () => isLive() ? Date.now() : openmct.time.getBounds().end;
      const page = object.configuration.page;
      let selectedDevice = 'launch-console';
      let eventRecords = [], eventFailure = false, packetVersion = 0, engineeringStage = 'booster';
      let appliedEventRange = {from: '', to: ''};
      const text = (selector, value) => {const element = root.querySelector(selector); if (element && element.textContent !== String(value)) element.textContent = value;};
      const href = key => `#/browse/neptune:root/neptune:${key}?hideTree=true&hideInspector=true`;
      const stagePanel = stage => `<section class="n-stage n-${stage}" aria-label="${stage} summary"><h2>${stage}</h2><div class="n-metrics"><div><label>Vertical velocity</label><strong>--<small> m/s</small></strong><span>Navigation not connected</span></div><div><label>Altitude</label><strong><b data-${stage}-altitude>--</b><small> m</small></strong><span>Above launch</span></div><div><label>Battery</label><strong><b data-${stage}-battery>--</b><small> V</small></strong><span>Reported voltage</span></div></div><div class="n-stage-line"></div><p data-${stage}-status>Waiting for telemetry</p></section>`;
      const imagery = `<section class="n-media"><header><h2>Live imagery</h2><div class="n-actions"><button type="button" data-configure>Configure source</button><button type="button" data-expand>Expand</button></div></header><form class="n-media-form" hidden><label>Source URL<input type="url" name="url" placeholder="http://127.0.0.1:PORT/camera" required></label><label>Format<select name="format"><option value="image">Image / MJPEG</option><option value="video">Browser video</option></select></label><button type="submit">Connect</button><button type="button" data-disconnect>Disconnect</button></form><div class="n-media-frame"><p data-media-message>No image source connected</p><img alt="Configured camera feed" hidden><video controls muted playsinline hidden></video></div></section>`;
      const timeline = `<section class="n-timeline"><header><h2>Mission timeline</h2><label>Stage <select data-timeline-stage><option>Booster</option><option>Sustainer</option></select></label><span data-flight-state>Booster flight state unknown</span></header><ol>${['Liftoff', 'Burnout', 'Separation', 'Apogee', 'Deployment', 'Touchdown'].map(name => `<li><strong>${name}</strong><span>Unconfirmed</span></li>`).join('')}</ol></section>`;
      const deviceInventory = `<section class="n-device-inventory"><header class="n-device-heading"><h2>Devices</h2><span>${devices.length} devices</span></header><div class="n-device-layout"><div class="n-device-groups">${[['boat', 'Ground-station boat'], ['barge', 'Launch barge'], ['vehicle', 'Vehicle']].map(([group, title]) => `<section><h3>${title}</h3><div class="n-table-wrap"><table class="n-device-table"><thead><tr><th scope="col">Device</th><th scope="col">Reception</th><th scope="col">Last update / UTC</th></tr></thead><tbody>${devices.filter(device => device.group === group).map(device => `<tr data-device-row="${device.key}"><th scope="row"><button type="button" data-device="${device.key}" aria-pressed="false">${device.name}</button></th><td data-device-status="${device.key}">Unavailable</td><td data-device-time="${device.key}">--</td></tr>`).join('')}</tbody></table></div></section>`).join('')}</div><aside class="n-device-panel" aria-label="Selected device"><h3 data-device-name></h3><dl data-device-readings></dl></aside></div></section>`;
      const recoveryPanel = `<div class="n-recovery-layout"><section class="n-map-panel"><header><h2>Recovery map</h2><button type="button" data-reset-gulf>Reset Gulf view</button></header><div class="n-map" data-position-map role="region" aria-label="Recovery position map"></div><div class="n-map-key"><span>Booster / no fix</span><span>Sustainer / no fix</span></div><p data-map-status role="status">Loading map...</p><div class="n-map-actions"><label><input type="checkbox" disabled>Position history</label><label><input type="checkbox" disabled>Predicted splashdown</label></div></section><div class="n-recovery-stages">${['Booster', 'Sustainer'].map(stage => `<section class="n-recovery-stage"><header><h2>${stage}</h2><button type="button" disabled title="No position">Copy coordinates<span class="n-sr-only"> / ${stage}</span></button></header><dl class="n-readings">${['Latitude', 'Longitude', 'Fix time / UTC', 'Fix age', 'Position source', 'Accuracy', 'Predicted splashdown'].map(label => `<dt>${label}</dt><dd>--</dd>`).join('')}<dt>Parachute</dt><dd>Unknown</dd><dt>Flotation</dt><dd>Unknown</dd></dl></section>`).join('')}</div></div>`;
      const eventPanel = `<section class="n-event-log"><header class="n-device-heading"><h2>Events</h2><span data-event-count>Latest 100</span></header><form class="n-filters" data-event-filters><label>Source<select name="source"><option value="">All sources</option></select></label><label>Severity<select name="severity"><option value="">All severities</option>${['INFO', 'WATCH', 'WARNING', 'DISTRESS', 'CRITICAL', 'SEVERE', 'ERROR'].map(name => `<option>${name}</option>`).join('')}</select></label><label>Search<input type="search" name="search" placeholder="Search events"></label><label>From / UTC<input type="datetime-local" name="from" step="1"></label><label>To / UTC<input type="datetime-local" name="to" step="1"></label><button type="submit">Apply</button><button type="reset">Clear</button></form><div class="n-table-wrap"><table class="n-data-table n-event-table"><thead><tr><th scope="col">Time / UTC</th><th scope="col">Source</th><th scope="col">Severity</th><th scope="col">Event</th></tr></thead><tbody data-event-rows></tbody></table></div></section>`;
      const engineeringPanel = `<section><header class="n-device-heading"><h2>Engineering</h2><a class="n-tool-link" href="http://127.0.0.1:8091/" target="_blank" rel="noopener">Yamcs tools</a></header><div class="n-filters"><label>Source<select data-engineering-source><option value="booster">Booster flight computer</option><option value="sustainer">Sustainer flight computer</option></select></label><label>Packet<select aria-label="Packet type"><option>BasicFlightStatus</option></select></label><a class="n-tool-link" data-all-fields href="${href('booster')}">All decoded fields</a></div><div class="n-engineering-layout"><section><h2>Decoded fields</h2><div class="n-table-wrap"><table class="n-data-table"><thead><tr><th scope="col">Field</th><th scope="col">Value</th><th scope="col">Quality</th><th scope="col">Time / UTC</th></tr></thead><tbody data-engineering-fields></tbody></table></div></section><section><h2>Source metadata</h2><dl class="n-readings" data-engineering-metadata></dl><h2 class="n-section-heading">Archived packet</h2><pre class="n-packet-bytes" data-packet-bytes>--</pre><dl class="n-readings" data-packet-metadata></dl></section></div></section>`;

      function setReadings(element, readings) {
        element.replaceChildren();
        for (const [name, value] of readings) {
          const label = document.createElement('dt'), reading = document.createElement('dd');
          label.textContent = name; reading.textContent = value; element.append(label, reading);
        }
      }

      function renderEngineering() {
        if (page !== 'engineering') return;
        const values = samples[engineeringStage], flags = values.data_flags;
        const rows = root.querySelector('[data-engineering-fields]'); rows.replaceChildren();
        for (const [field, name, unit, bit] of [['altitude_above_launch_m', 'Altitude above launch', 'm', 1], ['battery_voltage_v', 'Battery voltage', 'V', 2], ['altitude_age_ms', 'Altitude age at assembly', 'ms'], ['battery_age_ms', 'Battery age at assembly', 'ms'], ['data_flags', 'Data flags', ''], ['crc32', 'Received CRC-32', '']]) {
          const sample = values[field], row = document.createElement('tr');
          const quality = !sample ? 'Unavailable' : bit ? flags?.time !== sample.time ? 'Unmatched' : flags.value & bit ? 'Usable' : 'Unusable' : '--';
          const value = !sample ? '--' : field === 'crc32' ? `0x${sample.value.toString(16).padStart(8, '0').toUpperCase()}` : `${sample.value}${unit ? ' ' + unit : ''}`;
          for (const valueText of [name, value, quality, sample ? new Date(sample.time).toISOString().slice(11, 23) : '--']) {const cell = document.createElement('td'); cell.textContent = valueText; row.append(cell);}
          rows.append(row);
        }
        const status = deviceSnapshot(devices.find(device => device.stage === engineeringStage));
        setReadings(root.querySelector('[data-engineering-metadata]'), [['Reception', status.status], ['Startup ID', values.source_boot_id?.value ?? '--'], ['Uptime', values.packet_time_ms ? `${(values.packet_time_ms.value / 1000).toFixed(1)} s` : '--'], ['Firmware', '--'], ['Packet rate', '--'], ['Sequence gaps', '--'], ['CRC errors', '--'], ['Decode errors', '--'], ['RSSI', '--'], ['SNR', '--']]);
        root.querySelector('[data-all-fields]').href = href(engineeringStage);
      }

      async function loadEngineeringPacket() {
        if (page !== 'engineering') return;
        const version = ++packetVersion;
        text('[data-packet-bytes]', 'Loading...');
        root.querySelector('[data-packet-metadata]').replaceChildren();
        const query = new URLSearchParams({name: `/neptune/${engineeringStage}/BasicFlightStatus`, limit: '1', order: 'desc'});
        if (!isLive()) {const bounds = openmct.time.getBounds(); query.set('start', new Date(bounds.start).toISOString()); query.set('stop', new Date(bounds.end + 1).toISOString());}
        const response = await fetch(`/yamcs/api/archive/neptune/packets?${query}`);
        if (stopped || version !== packetVersion) return;
        if (!response.ok) {text('[data-packet-bytes]', 'Packet archive unavailable'); return;}
        const data = await response.json(), packet = (data.packets || data.packet || [])[0];
        if (stopped || version !== packetVersion) return;
        if (!packet) {text('[data-packet-bytes]', 'No archived packet'); return;}
        setReadings(root.querySelector('[data-packet-metadata]'), [['Packet', packet.id?.name ?? '--'], ['Generated / UTC', packet.generationTime ?? '--'], ['Received / UTC', packet.receptionTime ?? '--'], ['Archive sequence', packet.sequenceNumber ?? '--'], ['Size', `${packet.size ?? '--'} bytes`], ['Link', packet.link ?? '--']]);
        const bytes = Array.from(atob(packet.packet || ''), character => character.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase());
        text('[data-packet-bytes]', Array.from({length: Math.ceil(bytes.length / 16)}, (_, row) => `${(row * 16).toString(16).padStart(4, '0')}  ${bytes.slice(row * 16, row * 16 + 16).join(' ')}`).join('\n') || '--');
      }

      function renderEvents() {
        if (page !== 'events') return;
        const form = root.querySelector('[data-event-filters]'), body = root.querySelector('[data-event-rows]');
        const search = form.elements.search.value.toLowerCase(), source = form.elements.source.value, severity = form.elements.severity.value;
        const filtered = eventRecords.filter(event => (!source || event.source === source) && (!severity || event.severity === severity) && `${event.source || ''} ${event.type || ''} ${event.message || ''}`.toLowerCase().includes(search));
        body.replaceChildren();
        text('[data-event-count]', `${filtered.length} shown / latest ${eventRecords.length}${eventRecords.length === 100 ? '+' : ''}`);
        if (!filtered.length) {const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 4; cell.textContent = eventFailure ? 'Event service unavailable' : eventRecords.length ? 'No matching events' : 'No events'; row.append(cell); body.append(row);}
        for (const event of filtered) {
          const row = document.createElement('tr');
          for (const value of [(event.generationTime || '--').replace('T', ' ').replace('Z', ''), event.source || '--', event.severity || '--']) {const cell = document.createElement('td'); cell.textContent = value; row.append(cell);}
          const cell = document.createElement('td'), button = document.createElement('button'); button.type = 'button'; button.textContent = event.message || event.type || 'Event';
          button.onclick = () => {const details = document.createElement('dl'); details.className = 'n-readings'; setReadings(details, [['Source', event.source || '--'], ['Severity', event.severity || '--'], ['Type', event.type || '--'], ['Occurred / UTC', event.generationTime || '--'], ['Received / UTC', event.receptionTime || '--'], ['Sequence', event.seqNumber ?? '--'], ['Message', event.message || '--']]); showDialog('Event details', details);};
          cell.append(button); row.append(cell); body.append(row);
        }
      }

      function deviceSnapshot(device) {
        const values = device.stage ? samples[device.stage] : {}, flags = values.data_flags;
        const age = flags ? Math.max(0, (cursor() - flags.time) / 1000) : null;
        const status = !flags ? 'Unavailable' : age > 5 ? 'Stale' : isLive() ? 'Receiving' : 'Archived';
        const readings = device.stage ? [
          ['Uptime', flags && age <= 5 && values.packet_time_ms?.time === flags.time ? `${(values.packet_time_ms.value / 1000).toLocaleString('en-US', {maximumFractionDigits: 1})} s` : '--'],
          ['Battery voltage', flags && age <= 5 && (flags.value & 2) && values.battery_voltage_v?.time === flags.time && Number.isFinite(values.battery_voltage_v.value) ? `${values.battery_voltage_v.value.toFixed(1)} V` : '--'],
          ['Sensor status', 'Unknown'], ['Recorder status', 'Unknown'], ['Satellite tracking', 'Unknown']
        ] : device.readings.map(name => [name, '--']);
        return {status, time: flags ? new Date(flags.time).toISOString() : null, details: [
          ['Location', {boat: 'Ground-station boat', barge: 'Launch barge', vehicle: 'Vehicle'}[device.group]],
          ['Reception', status], ['Health', 'Unknown'], ['Last update / UTC', flags ? new Date(flags.time).toISOString().replace('T', ' ').replace('Z', '') : '--'],
          ['Sample age', age === null ? '--' : `${age.toFixed(1)} s`], ['Expected route', device.route], ...readings, ['Faults', 'Unknown']
        ]};
      }

      function renderDevices() {
        if (page !== 'devices') return;
        for (const device of devices) {
          const snapshot = deviceSnapshot(device), selected = device.key === selectedDevice;
          text(`[data-device-status="${device.key}"]`, snapshot.status);
          text(`[data-device-time="${device.key}"]`, snapshot.time ? snapshot.time.slice(11, 19) : '--');
          root.querySelector(`[data-device="${device.key}"]`).setAttribute('aria-pressed', String(selected));
          root.querySelector(`[data-device-row="${device.key}"]`).classList.toggle('n-device-selected', selected);
          if (selected) {
            text('[data-device-name]', device.name);
            root.querySelector('[data-view-feed]').hidden = device.key !== 'camera';
            const list = root.querySelector('[data-device-readings]'); list.replaceChildren();
            for (const [name, value] of snapshot.details) {
              const label = document.createElement('dt'), reading = document.createElement('dd');
              label.textContent = name; reading.textContent = value; list.append(label, reading);
            }
          }
        }
      }

      function showDialog(title, content) {
        const dialog = document.createElement('dialog'); dialog.className = 'n-dialog';
        const heading = document.createElement('h2'); heading.textContent = title; heading.id = 'neptune-dialog-title';
        const close = document.createElement('button'); close.textContent = 'Close'; close.type = 'button'; close.onclick = () => dialog.close();
        dialog.setAttribute('aria-labelledby', heading.id); dialog.append(heading, close, content); root.append(dialog);
        dialog.addEventListener('close', () => dialog.remove(), {once: true}); dialog.showModal();
        return dialog;
      }

      const plotPanel = (key, title) => `<section class="n-plot"><h2>${title}</h2><div data-plot="${key}"></div></section>`;

      function createPositionMap() {
        const element = root.querySelector('[data-position-map]');
        if (!element) return;
        if (!window.L) {text('[data-map-status]', 'Map unavailable.'); return;}
        const L = window.L;
        let compact = element.clientWidth < 600;
        positionMap = L.map(element, {center: gulfView.center, zoom: compact ? gulfView.zoom - 2 : gulfView.zoom, minZoom: 3, maxZoom: 18, zoomAnimation: false, fadeAnimation: false});
        positionMap.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
        let tileErrors = 0;
        const basemap = L.tileLayer(gulfView.tiles, {maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'});
        basemap.on('loading', () => {tileErrors = 0; text('[data-map-status]', 'Loading map...');});
        basemap.on('tileerror', () => {tileErrors++;});
        basemap.on('load', () => text('[data-map-status]', tileErrors ? 'Map tiles unavailable.' : ''));
        basemap.addTo(positionMap);
        L.control.scale({imperial: false}).addTo(positionMap);
        root.querySelector('[data-reset-gulf]').onclick = () => positionMap.setView(gulfView.center, compact ? gulfView.zoom - 2 : gulfView.zoom);
        mapResize = new ResizeObserver(() => {
          const nextCompact = element.clientWidth < 600;
          positionMap.invalidateSize({animate: false});
          if (nextCompact !== compact) {positionMap.setZoom(positionMap.getZoom() + (nextCompact ? -2 : 2)); compact = nextCompact;}
        });
        mapResize.observe(element);
      }

      function renderReadouts() {
        for (const stage of ['booster', 'sustainer']) {
          const values = samples[stage], flags = values.data_flags;
          const age = flags ? Math.max(0, (cursor() - flags.time) / 1000) : null;
          const stale = age !== null && age > 5;
          for (const [field, bit, selector, digits] of [['altitude_above_launch_m', 1, 'altitude', 0], ['battery_voltage_v', 2, 'battery', 1]]) {
            const sample = values[field];
            const usable = sample && flags && sample.time === flags.time && (flags.value & bit) !== 0 && Number.isFinite(sample.value);
            text(`[data-${stage}-${selector}]`, usable && !stale ? sample.value.toLocaleString('en-US', {maximumFractionDigits: digits}) : '--');
          }
          text(`[data-${stage}-status]`, age === null ? (isLive() ? 'Waiting for telemetry' : 'No archived sample in selected window') : `${stale ? 'STALE' : isLive() ? 'Receiving' : 'ARCHIVED'} / sample age ${age.toFixed(1)} s${isLive() ? '' : ' at cursor'}`);
          root.querySelector(`.n-${stage}`)?.classList.toggle('n-stale', stale);
        }
        const flags = Object.values(samples).map(values => values.data_flags);
        const receiving = flags.every(sample => sample && cursor() - sample.time < 5000);
        text('[data-link]', replayLoading ? 'Loading archived telemetry...' : replayError ? 'Archive unavailable' : receiving ? isLive() ? 'Both stages receiving' : 'Archived samples at cursor' : 'Telemetry incomplete / stale');

        text('[data-mode]', isLive() ? 'LIVE' : 'REPLAY');
        text('[data-cursor]', `${new Date(cursor()).toISOString().replace('T', ' ').slice(0, 23)} UTC`);
        renderDevices();
        renderEngineering();
      }

      async function loadReplay(version) {
        const bounds = openmct.time.getBounds(), archived = {booster: {}, sustainer: {}};
        const query = new URLSearchParams({start: new Date(bounds.start).toISOString(), stop: new Date(bounds.end + 1).toISOString(), order: 'desc', limit: '1'});
        await Promise.all(['booster', 'sustainer'].flatMap(stage => fields.map(async field => {
          const response = await fetch(`/yamcs/api/archive/neptune/parameters/neptune/${stage}/${field}?${query}`);
          if (!response.ok) throw new Error('Archive unavailable');
          const datum = (await response.json()).parameter?.[0];
          if (!datum || datum.acquisitionStatus !== 'ACQUIRED') return;
          const value = datum.engValue;
          const raw = value?.doubleValue ?? value?.floatValue ?? value?.uint32Value ?? value?.sint32Value ?? value?.uint64Value ?? value?.sint64Value;
          archived[stage][field] = {value: Number(raw), time: Date.parse(datum.generationTime)};
        })));
        if (stopped || isLive() || version !== replayVersion) return;
        samples = archived; replayLoading = false; renderReadouts();
      }

      function synchronizeTime() {
        const version = ++replayVersion;
        clearTimeout(replayTimer); replayError = false;
        samples = isLive() ? liveSamples : {booster: {}, sustainer: {}};
        replayLoading = !isLive(); renderReadouts();
        syncMedia();
        if (!isLive()) replayTimer = setTimeout(() => loadReplay(version).catch(() => {
          if (stopped || isLive() || version !== replayVersion) return;
          replayLoading = false; replayError = true; renderReadouts();
        }), 150);
        loadEvents().catch(() => text('[data-event]', 'Ground event service unavailable'));
        loadEngineeringPacket().catch(() => text('[data-packet-bytes]', 'Packet archive unavailable'));
      }

      async function connectTelemetry() {
        for (const stage of ['booster', 'sustainer']) {
          for (const field of fields) {
            const parameter = await openmct.objects.get({namespace: 'taxonomy', key: `~neptune~${stage}~${field}`});
            if (stopped) return;
            const update = datum => {
              if (!datum || stopped) return;
              const time = typeof datum.timestamp === 'number' ? datum.timestamp : Date.parse(datum.timestamp);
              if (!liveSamples[stage][field] || time >= liveSamples[stage][field].time) liveSamples[stage][field] = {value: datum.value, time};
              renderReadouts();
            };
            subscriptions.push(openmct.telemetry.subscribe(parameter, update));
            openmct.telemetry.request(parameter, {strategy: 'latest'}).then(data => update(Array.isArray(data) ? data.at(-1) : data)).catch(() => text('[data-link]', 'Latest sample unavailable'));
          }
        }
      }

      function configureImagery() {
        const form = root.querySelector('.n-media-form');
        if (!form) return;
        form.elements.url.value = imagerySource.url; form.elements.format.value = imagerySource.format;
        const image = root.querySelector('.n-media-frame img'), video = root.querySelector('video');
        const reset = () => {image.hidden = true; image.removeAttribute('src'); video.pause(); video.hidden = true; video.removeAttribute('src'); video.load();};
        syncMedia = () => {
          reset();
          root.querySelector('[data-configure]').disabled = !isLive();
          form.hidden = true;
          root.querySelector('[data-media-message]').hidden = false;
          if (!isLive()) {text('[data-media-message]', 'REPLAY / no archived imagery connected'); return;}
          if (!imagerySource.url) {text('[data-media-message]', 'No image source connected'); return;}
          const media = imagerySource.format === 'image' ? image : video;
          media.hidden = false; media.src = imagerySource.url;
          text('[data-media-message]', 'Opening configured source...');
        };
        root.querySelector('[data-configure]').onclick = () => {form.hidden = !form.hidden; if (!form.hidden) form.elements.url.focus();};
        form.onsubmit = event => {
          event.preventDefault();
          const url = new URL(form.elements.url.value);
          if (!['http:', 'https:'].includes(url.protocol)) return;
          imagerySource.url = url.href; imagerySource.format = form.elements.format.value;
          syncMedia();
        };
        image.onload = video.onloadeddata = () => {root.querySelector('[data-media-message]').hidden = true;};
        image.onerror = video.onerror = () => {text('[data-media-message]', 'Source unavailable or unsupported'); root.querySelector('[data-media-message]').hidden = false;};
        root.querySelector('[data-disconnect]').onclick = () => {imagerySource.url = ''; form.elements.url.value = ''; reset(); text('[data-media-message]', 'No image source connected'); root.querySelector('[data-media-message]').hidden = false;};
        root.querySelector('[data-expand]').onclick = () => {
          const frame = root.querySelector('.n-media-frame'), parent = frame.parentNode, next = frame.nextSibling;
          const dialog = showDialog('Imagery', frame); dialog.classList.add('n-imagery-dialog');
          dialog.addEventListener('close', () => parent.insertBefore(frame, next), {once: true});
        };
        syncMedia();
      }

      async function loadEvents() {
        const version = ++eventVersion;
        text('[data-event]', 'Loading events for selected time...');
        const query = new URLSearchParams({limit: page === 'events' ? '100' : '6', order: 'desc'});
        if (!isLive()) {const bounds = openmct.time.getBounds(); query.set('start', new Date(bounds.start).toISOString()); query.set('stop', new Date(bounds.end + 1).toISOString());}
        const filters = root.querySelector('[data-event-filters]');
        if (filters) {
          for (const [field, parameter] of [['from', 'start'], ['to', 'stop']]) {
            const value = appliedEventRange[field];
            if (value) {
              const bound = new Date(value + 'Z').getTime(), previous = query.get(parameter);
              query.set(parameter, new Date(previous ? (parameter === 'start' ? Math.max : Math.min)(Date.parse(previous), bound) : bound).toISOString());
            }
          }
        }
        if (query.has('start') && query.has('stop') && Date.parse(query.get('start')) >= Date.parse(query.get('stop'))) {eventRecords = []; eventFailure = false; renderEvents(); text('[data-event]', 'No events'); return;}
        const response = await fetch(`/yamcs/api/archive/neptune/events?${query}`).catch(() => null);
        if (stopped || version !== eventVersion) return;
        if (!response?.ok) {eventRecords = []; eventFailure = true; renderEvents(); text('[data-event]', 'Ground event service unavailable'); return;}
        const data = await response.json();
        const events = data.event || data.events || [];
        if (stopped || version !== eventVersion) return;
        text('[data-event]', events.length ? events[0].message : 'No received ground events');
        if (page === 'events') {
          eventRecords = events; eventFailure = false;
          const source = filters.elements.source, selected = source.value;
          source.replaceChildren(new Option('All sources', ''));
          for (const name of [...new Set([...events.map(event => event.source).filter(Boolean), ...(selected ? [selected] : [])])].sort()) source.add(new Option(name, name));
          source.value = selected; renderEvents();
        }
      }

      return {
        show(element) {
          root = document.createElement('div'); root.className = 'n-console'; element.append(root);
          const stages = `<div class="n-stages">${stagePanel('booster')}${stagePanel('sustainer')}</div>`;

          let content = page === 'overview' ? `<div class="n-top">${stages}${imagery}</div><div class="n-plots">${plotPanel('altitude', 'Altitude / both stages')}${plotPanel('battery', 'Battery voltage / both stages')}</div>${timeline}` : '';

          if (page === 'devices') content = deviceInventory;
          if (page === 'recovery') content = recoveryPanel;
          if (page === 'events') content = eventPanel;
          if (page === 'engineering') content = engineeringPanel;
          root.innerHTML = `<header class="n-header"><h1>NEPTUNE</h1><nav aria-label="Mission displays">${Object.entries(consolePages).map(([key, name]) => `<a href="${href(key)}" ${page === key ? 'aria-current="page"' : ''}>${name}</a>`).join('')}</nav><div class="n-header-controls"><button type="button" data-theme-toggle>Black / White</button><button type="button" data-focus aria-pressed="false">Focus</button></div></header><div class="n-status"><strong data-mode>LIVE</strong><span data-link>Waiting for telemetry</span><time data-cursor></time><span>Monitoring only</span></div><main class="n-content">${content}</main><footer class="n-events"><strong>GROUND EVENTS</strong><span data-event>Loading event service...</span></footer>`;
          setTheme(localStorage.getItem('neptune-theme') === 'white' ? 'white' : 'black');
          const brand = root.querySelector('h1'), logo = document.getElementById('neptune-logo').content.cloneNode(true);
          logo.querySelector('svg').setAttribute('viewBox', '120 120 1360 400');
          brand.className = 'n-brand'; brand.setAttribute('aria-label', 'Project Neptune'); brand.replaceChildren(logo);
          root.querySelector('[data-theme-toggle]').onclick = () => setTheme(document.documentElement.dataset.neptuneTheme === 'white' ? 'black' : 'white');
          const focus = root.querySelector('[data-focus]');
          const leaveFocus = event => {if (event.key === 'Escape') {root.classList.remove('n-focus'); focus.setAttribute('aria-pressed', 'false'); focus.textContent = 'Focus';}};
          focus.onclick = () => {const active = root.classList.toggle('n-focus'); focus.setAttribute('aria-pressed', String(active)); focus.textContent = active ? 'Exit focus' : 'Focus'; positionMap?.invalidateSize({animate: false});};
          document.addEventListener('keydown', leaveFocus);
          subscriptions.push(() => document.removeEventListener('keydown', leaveFocus));
          root.querySelector('[data-timeline-stage]')?.addEventListener('change', event => text('[data-flight-state]', `${event.target.value} flight state unknown`));
          if (page === 'devices') {
            const feedLink = document.createElement('a'); feedLink.className = 'n-tool-link'; feedLink.dataset.viewFeed = ''; feedLink.href = href('overview'); feedLink.textContent = 'View feed'; feedLink.hidden = true;
            root.querySelector('.n-device-panel').append(feedLink);
          }
          root.querySelectorAll('[data-device]').forEach(button => {button.onclick = () => {selectedDevice = button.dataset.device; renderDevices(); if (root.clientWidth <= 900) root.querySelector('.n-device-panel').scrollIntoView({block: 'start'});};});
          const eventFilters = root.querySelector('[data-event-filters]');
          if (eventFilters) {
            eventFilters.oninput = event => {if (['source', 'severity', 'search'].includes(event.target.name)) renderEvents(); else eventFilters.elements.to.setCustomValidity('');};
            eventFilters.onsubmit = event => {
              event.preventDefault();
              const from = eventFilters.elements.from.value, to = eventFilters.elements.to.value;
              eventFilters.elements.to.setCustomValidity(from && to && from >= to ? 'End time must follow start time.' : '');
              if (eventFilters.reportValidity()) {appliedEventRange = {from, to}; loadEvents().catch(() => text('[data-event]', 'Ground event service unavailable'));}
            };
            eventFilters.onreset = () => {appliedEventRange = {from: '', to: ''}; eventFilters.elements.to.setCustomValidity(''); setTimeout(() => {if (!stopped) loadEvents().catch(() => text('[data-event]', 'Ground event service unavailable'));}, 0);};
          }
          root.querySelector('[data-engineering-source]')?.addEventListener('change', event => {engineeringStage = event.target.value; renderEngineering(); loadEngineeringPacket().catch(() => text('[data-packet-bytes]', 'Packet archive unavailable'));});
          for (const element of root.querySelectorAll('[data-plot]')) {
            const key = element.dataset.plot;
            if (!plotCache.has(key)) {
              const host = document.createElement('div'), entry = {host};
              host.className = 'n-native-plot'; plotCache.set(key, entry);
              openmct.objects.get(objects[key].identifier).then(plot => {
                entry.view = openmct.objectViews.getByProviderKey('plot-overlay').view(plot, [plot, objects.overview, objects.root]);
                entry.view.show(host, false, {renderWhenVisible: callback => {if (!host.isConnected) return false; requestAnimationFrame(callback); return true;}});
              });
            }
            element.append(plotCache.get(key).host);
          }
          configureImagery(); createPositionMap();
          if (positionMap) {
            const controls = document.createElement('div'); controls.className = 'n-map-actions';
            controls.innerHTML = '<button type="button" disabled title="Position unavailable">Follow booster</button><button type="button" disabled title="Position unavailable">Follow sustainer</button><button type="button" disabled title="Position unavailable">Fit both stages</button>';
            root.querySelector('.n-map-key').before(controls);
          }
          openmct.time.on('modeChanged', synchronizeTime);
          const boundsChanged = () => {if (!isLive()) synchronizeTime();};
          openmct.time.on('boundsChanged', boundsChanged);
          subscriptions.push(() => {openmct.time.off('modeChanged', synchronizeTime); openmct.time.off('boundsChanged', boundsChanged);});
          connectTelemetry().catch(() => text('[data-link]', 'Unable to connect to telemetry'));
          synchronizeTime();
          let ticks = 0;
          timer = setInterval(() => {renderReadouts(); if (++ticks % 5 === 0) {loadEvents().catch(() => text('[data-event]', 'Ground event service unavailable')); loadEngineeringPacket().catch(() => text('[data-packet-bytes]', 'Packet archive unavailable'));}}, 1000);
        },
        destroy() {stopped = true; clearInterval(timer); clearTimeout(replayTimer); subscriptions.forEach(unsubscribe => unsubscribe()); mapResize?.disconnect(); positionMap?.remove(); root.querySelectorAll('dialog').forEach(dialog => dialog.close()); root.querySelector('video')?.pause(); root.querySelector('img')?.removeAttribute('src'); root.remove();}
      };
    }
  });
}

if (typeof window !== 'undefined') {
    const openmct = window.openmct;
    openmct.setAssetPath('/vendor/openmct/');
    openmct.install(openmct.plugins.LocalStorage());
    openmct.install(openmct.plugins.MyItems());
    openmct.install(openmct.plugins.Espresso());
    openmct.install(openmct.plugins.UTCTimeSystem());
    openmct.install(openmct.plugins.LADTable());
    openmct.install(openmct.plugins.Conductor({menuOptions: [
      {name: 'Realtime', timeSystem: 'utc', clock: 'local', clockOffsets: {start: -120000, end: 0}},
      {name: 'Historical', timeSystem: 'utc', bounds: {start: Date.now() - 120000, end: Date.now()}}
    ]}));
    const origin = window.location.origin;
    openmct.install(window.NeptuneYamcs.default({
      yamcsDictionaryEndpoint: `${origin}/yamcs/`, yamcsHistoricalEndpoint: `${origin}/yamcs/`,
      yamcsWebsocketEndpoint: `${origin.replace(/^http/, 'ws')}/yamcs/api/websocket`,
      yamcsUserEndpoint: `${origin}/yamcs/api/user/`,
      yamcsInstance: 'neptune', yamcsProcessor: 'realtime', yamcsFolder: 'Yamcs parameter dictionary',
      throttleRate: 1000, maxBufferSize: 1000000
    }));
    const objects = missionObjects();
    for (const model of Object.values(objects)) {
      if (model.type === 'telemetry.plot.overlay') {
        const initial = {identifier: model.identifier};
        openmct.types.get(model.type).definition.initialize(initial);
        model.configuration = {...initial.configuration, ...model.configuration};
        model.configuration.series = model.composition.map(identifier => ({identifier, ...(identifier.key.startsWith('~neptune~sustainer~') ? {color: '#FFC904'} : {})}));
      }
    }
    openmct.objects.addProvider('neptune', {get: async identifier => objects[identifier.key] ? structuredClone(objects[identifier.key]) : undefined});
    openmct.objects.addRoot({namespace: 'neptune', key: 'root'});
    openmct.objects.addGetInterceptor({appliesTo: identifier => identifier.namespace === 'taxonomy', invoke: parameterLabel});
    installConsole(openmct, objects);
    if (!window.location.hash || window.location.hash === '#/') window.location.hash = '#/browse/neptune:root/neptune:overview';
    const route = new URL(window.location.hash.slice(1), window.location.origin);
    if (route.pathname === '/browse/neptune:root/neptune:trajectory') route.pathname = '/browse/neptune:root/neptune:recovery';
    if (route.pathname === '/browse/neptune:root/neptune:health') route.pathname = '/browse/neptune:root/neptune:devices';
    route.searchParams.set('hideTree', 'true'); route.searchParams.set('hideInspector', 'true');
    if (route.searchParams.get('view') === 'flexible-layout') route.searchParams.delete('view');
    window.location.hash = route.pathname + route.search;
    openmct.start(document.getElementById('openmct'));
}
