"""Synthetic Neptune telemetry source."""

import argparse
import math
import socket
import struct
import sys
import time
import zlib
import secrets

def encode_packet(apid, sequence, readings, *, boot_id, packet_time_ms):
    if type(apid) is not int or not 0 <= apid <= 2047:
        raise ValueError("APID must be an integer from 0 to 2047")
    if type(sequence) is not int or not 0 <= sequence < 16384:
        raise ValueError("Sequence must be an integer from 0 to 16383")

    altitude_m, battery_v = readings
    if not all(math.isfinite(value) for value in readings):
        raise ValueError("Simulated readings must be finite")

    body = struct.pack(
        ">HHHBBIIIffII",
        apid,
        0xC000 | sequence,
        33,
        1,
        0,
        boot_id,
        packet_time_ms,
        0b111,
        altitude_m,
        battery_v,
        0,
        0,
    )
    crc = zlib.crc32(body)
    return body + struct.pack(">I", crc)


def next_sequence(sequence):
    if type(sequence) is not int or not 0 <= sequence < 16384:
        raise ValueError("Sequence must be an integer from 0 to 16383")
    return (sequence + 1) % 16384


def make_listener(port=10015):
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen(1)
        listener.settimeout(1.0)
        return listener
    except OSError:
        listener.close()
        raise


def make_readings(stage, t, scenario):
    if stage not in ("booster", "sustainer") or not math.isfinite(t) or t < 0:
        raise ValueError("Expected a known stage and finite nonnegative elapsed time")
    if scenario not in ("normal", "stale", "alarm", "disconnect", "unknown", "malformed"):
        raise ValueError("Unknown scenario")
    if stage == "booster":
        if scenario == "stale" and 5 <= t < 12:
            return None
        battery = 10.0 if scenario == "alarm" and 5 <= t < 12 else 12.4
        return (100 + 5 * t, battery)
    return (200 + 10 * t, 12.6)


def serve(scenario, seconds=None):
    make_readings("booster", 0, scenario)
    if seconds is not None and (not math.isfinite(seconds) or seconds <= 0):
        raise ValueError("Run duration must be positive and finite")
    counters = {0x101: 1, 0x102: 1, 999: 1}
    boot_ids = { apid: secrets.randbelow(0xFFFFFFFF) + 1 for apid in counters }
    source_started = time.monotonic()
    start = None
    fault_done = False
    try:
        with make_listener() as listener:
            print(f"Mock gateway listening on 127.0.0.1:10015; scenario={scenario}", flush=True)
            while start is None or seconds is None or time.monotonic() - start < seconds:
                try:
                    client, address = listener.accept()
                except TimeoutError:
                    continue
                with client:
                    client.settimeout(2.0)
                    print(f"Yamcs client connected from {address}", flush=True)
                    if start is None:
                        start = time.monotonic()
                    deadline = time.monotonic()
                    try:
                        while seconds is None or time.monotonic() - start < seconds:
                            t = time.monotonic() - start
                            if scenario in ("disconnect", "malformed") and t >= 5 and not fault_done:
                                fault_done = True
                                if scenario == "malformed":
                                    client.sendall(struct.pack(">HHH", 0x101, 0xC001, 65535))
                                print(f"Injecting {scenario}; closing this connection", flush=True)
                                break
                            if scenario == "unknown" and 5 <= t < 12:
                                frames = [(999, (333.0, 12.0))]
                            else:
                                frames = [ (0x101, make_readings("booster", t, scenario)), (0x102, make_readings("sustainer", t, scenario)),]
                            for apid, values in frames:
                                if values is not None:
                                    packet_time_ms = int((time.monotonic() - source_started) * 1000) & 0xFFFFFFFF
                                    packet = encode_packet(
                                    apid,
                                    counters[apid],
                                    values,
                                    boot_id=boot_ids[apid],
                                    packet_time_ms=packet_time_ms,
                                    )
                                    client.sendall(packet)
                                    counters[apid] = next_sequence(counters[apid])
                            deadline += 1.0
                            time.sleep(max(0.0, deadline - time.monotonic()))
                    except OSError as error:
                        print(f"Telemetry connection ended: {error}", flush=True)
    except KeyboardInterrupt:
        print("Mock gateway interrupted", flush=True)
    finally:
        print("Mock gateway stopped", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Local Neptune teaching telemetry source; no hardware commands")
    parser.add_argument("--scenario", choices=("normal", "stale", "alarm", "disconnect", "unknown", "malformed"), default="normal")
    parser.add_argument("--seconds", type=float)
    args = parser.parse_args()
    if args.seconds is not None and (not math.isfinite(args.seconds) or args.seconds <= 0):
        parser.error("--seconds must be positive and finite")
    try:
        serve(args.scenario, args.seconds)
    except OSError as error:
        print(f"Cannot use telemetry endpoint 127.0.0.1:10015: {error}", file=sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
