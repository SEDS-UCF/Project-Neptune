package com.example.myproject;

import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;

import org.yamcs.TmPacket;
import org.yamcs.YConfiguration;
import org.yamcs.tctm.AbstractPacketPreprocessor;
import org.yamcs.utils.TimeEncoding;
import java.util.zip.CRC32;


public class MyPacketPreprocessor extends AbstractPacketPreprocessor {

    private Map<Integer, Integer> seqCounts = new HashMap<>();
    private Map<Integer, Long> bootIds = new HashMap<>();

    // Constructor used when this preprocessor is used without YAML configuration
    public MyPacketPreprocessor(String yamcsInstance) {
        this(yamcsInstance, YConfiguration.emptyConfig());
    }

    // Constructor used when this preprocessor is used with YAML configuration
    public MyPacketPreprocessor(String yamcsInstance, YConfiguration config) {
        super(yamcsInstance, config);
    }

    @Override
    public TmPacket process(TmPacket packet) {

        byte[] bytes = packet.getPacket();
        if (bytes.length != 40) {eventProducer.sendWarning("INVALID_LENGTH", "Expected a 40-byte BasicFlightStatus packet; received " + bytes.length);
        return null;
    }

    CRC32 crc = new CRC32();
    crc.update(bytes, 0, 36);
    long receivedCrc = Integer.toUnsignedLong(ByteBuffer.wrap(bytes).getInt(36));

if (crc.getValue() != receivedCrc) {
    eventProducer.sendWarning("CRC_MISMATCH", "Packet failed CRC-32 verification");
    return null;
}

        // Verify continuity for a given APID based on the CCSDS sequence counter
        ByteBuffer buffer = ByteBuffer.wrap(bytes);
        int apidseqcount = buffer.getInt(0);
        int packetId = Short.toUnsignedInt(buffer.getShort(0));
        int sequenceControl = Short.toUnsignedInt(buffer.getShort(2));
        int version = (packetId >>> 13) & 0x7;
        int packetType = (packetId >>> 12) & 0x1;
        int secondaryHeader = (packetId >>> 11) & 0x1;
        int apid = packetId & 0x07FF;
        int sequenceFlags = sequenceControl >>> 14;
        int seq = sequenceControl & 0x3FFF;
        int dataLength = Short.toUnsignedInt(buffer.getShort(4));
        int schemaVersion = Byte.toUnsignedInt(bytes[6]);

        if (version != 0 || packetType != 0 || secondaryHeader != 0
                || (apid != 0x101 && apid != 0x102)
                || sequenceFlags != 3 || dataLength != 33
                || schemaVersion != 1 || bytes[7] != 0) {
            eventProducer.sendWarning("UNSUPPORTED_PACKET",
                    "Packet does not match the supported BasicFlightStatus profile");
            return null; 
        } 
        long bootId = Integer.toUnsignedLong(buffer.getInt(8));
        int dataFlags = buffer.getInt(16);

        if (bootId == 0 || (dataFlags & ~0x7) != 0) {
            eventProducer.sendWarning("INVALID_METADATA",
                    "Packet has a zero boot ID or nonzero reserved flag bits");
            return null;
        }
        float altitude = buffer.getFloat(20);
        float battery = buffer.getFloat(24);
        long altitudeAge = Integer.toUnsignedLong(buffer.getInt(28));
        long batteryAge = Integer.toUnsignedLong(buffer.getInt(32));
        boolean altitudeUsable = (dataFlags & 0x1) != 0;
        boolean batteryUsable = (dataFlags & 0x2) != 0;

        boolean altitudeConsistent = altitudeUsable
                ? Float.isFinite(altitude) && altitudeAge != 0xFFFFFFFFL
                : Float.floatToRawIntBits(altitude) == 0 && altitudeAge == 0xFFFFFFFFL;

        boolean batteryConsistent = batteryUsable
                ? Float.isFinite(battery) && batteryAge != 0xFFFFFFFFL
                : Float.floatToRawIntBits(battery) == 0 && batteryAge == 0xFFFFFFFFL;

        if (!altitudeConsistent || !batteryConsistent) {
            eventProducer.sendWarning("INVALID_MEASUREMENT",
                    "Measurement values or ages disagree with their usable flags");
            return null;
        }

        Long oldBootId = bootIds.put(apid, bootId);
        Integer oldseq = seqCounts.put(apid, seq);

        if (oldBootId != null && oldBootId.longValue() == bootId
                && oldseq != null && ((seq - oldseq) & 0x3FFF) != 1) {
            eventProducer.sendWarning("SEQ_COUNT_JUMP",
                    "Sequence count jump for APID: " + apid
                            + " old seq: " + oldseq + " new seq: " + seq);
        }

        packet.setGenerationTime(TimeEncoding.getWallclockTime());

        packet.setSequenceCount(apidseqcount);

        return packet;
    }
}
