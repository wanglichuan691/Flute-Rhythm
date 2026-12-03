package cn.tempo.practice;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

/** Produces clicks on a PCM sample clock so UI scheduling cannot change the tempo. */
final class BeatPlayer {
    interface Listener {
        void onBeat(int beat);
        void onAudioError();
    }

    private static final int RATE = 48000;
    private static final int BLOCK = 240;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final short[] strong = click(1520, 0.74);
    private final short[] soft = click(960, 0.50);
    private volatile int generation;
    volatile int tempo = 120;
    volatile int meter = 4;

    BeatPlayer(Listener listener) { this.listener = listener; }

    void start() {
        int id = ++generation;
        new Thread(() -> play(id), "Metronome audio").start();
    }

    void stop() { generation++; }

    private static short[] click(double frequency, double amplitude) {
        short[] data = new short[RATE / 25];
        for (int i = 0; i < data.length; i++) {
            double seconds = (double) i / RATE;
            double envelope = Math.min(1.0, i / 36.0) * Math.exp(-150 * seconds);
            data[i] = (short) (32767 * amplitude * envelope * Math.sin(2 * Math.PI * frequency * seconds));
        }
        return data;
    }

    private void play(int id) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
        AudioTrack track = null;
        try {
            int minimum = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minimum <= 0) throw new IllegalStateException("Unsupported PCM format");
            track = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setBufferSizeInBytes(Math.max(minimum, BLOCK * 8)).setTransferMode(AudioTrack.MODE_STREAM).build();
            if (track.getState() != AudioTrack.STATE_INITIALIZED) throw new IllegalStateException("Audio unavailable");
            if (generation != id) return;
            track.play();
            short[] block = new short[BLOCK];
            long frame = 0;
            double nextBeat = 0;
            int toneIndex = 0, beat = 0, previousMeter = meter;
            short[] tone = soft;
            long previousHead = 0, wrap = 0;
            while (generation == id) {
                for (int i = 0; i < block.length; i++, frame++) {
                    if (frame >= Math.round(nextBeat)) {
                        int count = meter;
                        if (count != previousMeter) { beat = 0; previousMeter = count; }
                        final int audibleBeat = beat;
                        tone = beat == 0 ? strong : soft;
                        toneIndex = 0;
                        beat = (beat + 1) % count;
                        nextBeat += (60.0 * RATE) / tempo;
                        long head = (track.getPlaybackHeadPosition() & 0xffffffffL);
                        if (head < previousHead) wrap += 1L << 32;
                        previousHead = head;
                        long delay = Math.max(0L, (frame - wrap - head) * 1000 / RATE);
                        main.postDelayed(() -> { if (generation == id) listener.onBeat(audibleBeat); }, delay);
                    }
                    block[i] = toneIndex < tone.length ? tone[toneIndex++] : 0;
                }
                int offset = 0;
                while (offset < block.length && generation == id) {
                    int wrote = track.write(block, offset, block.length - offset, AudioTrack.WRITE_BLOCKING);
                    if (wrote <= 0) throw new IllegalStateException("PCM write failed");
                    offset += wrote;
                }
            }
        } catch (RuntimeException error) {
            main.post(() -> { if (generation == id) listener.onAudioError(); });
        } finally {
            if (track != null) {
                try { if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) { track.pause(); track.flush(); } }
                finally { track.release(); }
            }
        }
    }
}
