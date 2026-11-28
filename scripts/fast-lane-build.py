#!/usr/bin/env python3
"""Build a finished short from ALREADY-RENDERED clips: zero generation, zero retrials.

  python3 scripts/clip-library-index.py --link SESSION /tmp/clips
  python3 scripts/fast-lane-build.py --clips /tmp/clips --out outputs/x.mp4 \
      --hook "Can you bite this?" --caption "Smash it" --caption "Melt it" ... \
      [--scenario examples/local-scenarios/X.local-scenario.json]

Clip 1 is the hook cut (--hook-seconds), the last clip is the reveal, the rest get one caption each.
Picture: denoise, Lanczos upscale to 720x1280, mild sharpen, contrast/saturation lift. This only makes the
existing 384x640 detail look cleaner; it cannot add real detail (that needs a higher render preset).
Captions sit in a boxed band inside the Shorts safe zone, never over the middle of the frame.
Sound (only with --scenario): the recordings declared in audioPlan.foleySamples, each with a documented
source and licence. Cues without a recording stay silent; nothing is synthesized.
"""
import argparse, json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FONT = "/System/Library/Fonts/Supplemental/Impact.ttf"
W, H = 720, 1280
CAPTION_Y = 940          # keeps clear of the Shorts bottom UI (~y>1030) and of the subject
GRADE = "eq=contrast=1.08:saturation=1.12:gamma=1.06"
CLEAN = "hqdn3d=1.5:1.5:5:5"
SHARP = "unsharp=5:5:0.7:5:5:0.0"


def esc(text):
    return text.replace("\\", "\\\\").replace("'", "’").replace(":", "\\:").replace("%", "\\%")


def plan(n, hook_s, mid_s, last_s):
    durs = [hook_s] + [mid_s] * (n - 2) + [last_s]
    return durs, [sum(durs[:i]) for i in range(n)]


def foley(scenario):
    if not scenario:
        return {}
    d = json.loads(Path(scenario).read_text())
    out = {}
    for key, s in (d.get("audioPlan", {}).get("foleySamples") or {}).items():
        need = ("file", "license", "sourceUrl", "recordedAction")
        if not all(s.get(k) for k in need) or not (ROOT / s["file"]).is_file():
            print(f"skip foley '{key}': missing documentation or file", file=sys.stderr)
            continue
        out[key] = s
    return out


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--clips", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--hook", default="")
    a.add_argument("--caption", action="append", default=[])
    a.add_argument("--scenario")
    a.add_argument("--hook-seconds", type=float, default=2.0)
    a.add_argument("--cut-seconds", type=float, default=3.0)
    a.add_argument("--no-enhance", action="store_true")
    a.add_argument("--zoom", nargs=2, type=float, metavar=("START", "END"), default=None,
                   help="slow push-in per cut, e.g. --zoom 1.08 1.18 (1.0 = no zoom)")
    a.add_argument("--music", help="a licensed local track you supply; licence is YOUR responsibility")
    a.add_argument("--music-db", type=float, default=-20.0, help="music gain in dB under the recordings")
    a.add_argument("--music-start", type=float, default=0.0)
    a.add_argument("--cue", action="append", default=[], metavar="FILE@START[:LEN[:GAIN]]",
                   help="extra recorded cue from assets/foley/** at film second START; repeatable")
    a.add_argument("--asmr", action="store_true",
                   help="quiet, clean mix: denoise + band-limit each recording, room tone far down, no loudness boost")
    a = a.parse_args()
    clips = sorted(str(p) for p in Path(a.clips).glob("*.mp4"))
    if len(clips) < 3:
        sys.exit("need at least 3 clips")
    n = len(clips)
    if len(a.caption) not in (0, n - 2, n - 1):
        sys.exit(f"give 0, {n-2} or {n-1} captions (hook has its own text; the reveal may have one)")
    durs, starts = plan(n, a.hook_seconds, a.cut_seconds, 3.333)
    total = sum(durs)
    chain = "" if a.no_enhance else f",{CLEAN}"
    sharp = "" if a.no_enhance else f",{SHARP},{GRADE}"
    def zoom_filter(i):
        if not a.zoom or a.zoom == [1.0, 1.0]:
            return ""
        z0, z1 = a.zoom
        # time-driven scale then centre crop; plays the real footage (zoompan froze frames in testing)
        return (f",scale=w='trunc({W}*({z0}+({z1}-{z0})*t/{durs[i]})/2)*2':h=-2:eval=frame:flags=bicubic,"
                f"crop={W}:{H}")
    big = (W, H)
    fc = [f"[{i}:v]trim=0:{durs[i]},setpts=PTS-STARTPTS{chain},scale={big[0]}:{big[1]}:force_original_aspect_ratio=increase:"
          f"flags=lanczos,crop={big[0]}:{big[1]}{zoom_filter(i)}{sharp},fps=24[v{i}]" for i in range(n)]
    fc.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[cat]")
    draw = []
    if a.hook:
        draw.append(f"drawtext=fontfile={FONT}:text='{esc(a.hook.upper())}':fontsize=84:fontcolor=white:borderw=6:"
                    f"bordercolor=black:x=(w-text_w)/2:y=190:enable='between(t,0,{a.hook_seconds})'")
    caps = a.caption if len(a.caption) == n - 1 else a.caption + [""] if a.caption else []
    for i, text in enumerate(caps, start=1):
        if text:
            draw.append(f"drawtext=fontfile={FONT}:text='{esc(text)}':fontsize=60:fontcolor=white:box=1:"
                        f"boxcolor=black@0.55:boxborderw=18:x=(w-text_w)/2:y={CAPTION_Y}:"
                        f"enable='between(t,{starts[i]+0.15:.2f},{starts[i]+durs[i]-0.1:.2f})'")
    fc.append("[cat]" + (",".join(draw) if draw else "null") + "[vout]")
    inputs = [x for c in clips for x in ("-i", c)]
    fo = foley(a.scenario)
    clean = ",highpass=f=70,lowpass=f=13000,afftdn=nf=-30" if a.asmr else ""
    room_k, siz_k = (0.3, 0.9) if a.asmr else (1.0, 1.0)
    amap = []
    k = n
    labels = []
    if fo.get("room"):
        s = fo["room"]
        inputs += ["-ss", str(s.get("offsetSeconds", 0)), "-t", f"{total+1}", "-i", str(ROOT / s["file"])]
        fc.append(f"[{k}:a]volume={s.get('gain',0.45)*room_k:.3f}{clean},afade=t=in:d=1,afade=t=out:st={total-2:.2f}:d=2[amb]")
        labels.append("[amb]"); k += 1
    if fo.get("sizzle"):
        s = fo["sizzle"]
        span = min(starts[min(5, n - 1)] , total - 4) - starts[1]
        inputs += ["-stream_loop", "3", "-i", str(ROOT / s["file"])]
        fc.append(f"[{k}:a]atrim=0:{span:.2f},volume={s.get('gain',0.65)*siz_k:.3f}{clean},adelay={int(starts[1]*1000)}|{int(starts[1]*1000)},"
                  f"afade=t=in:d=0.8,afade=t=out:st={span-3:.2f}:d=3[siz]")
        labels.append("[siz]"); k += 1
    if fo.get("clink"):
        s = fo["clink"]
        t = int(starts[n - 1] * 1000)
        inputs += ["-i", str(ROOT / s["file"])]
        fc.append(f"[{k}:a]volume={s.get('gain',0.5)}{clean},adelay={t}|{t}[clk]")
        labels.append("[clk]"); k += 1
    for j, spec in enumerate(a.cue):
        fpart, _, rest = spec.partition("@")
        bits = rest.split(":")
        fpath = (ROOT / fpart).resolve()
        if not str(fpath).startswith(str(ROOT / "assets" / "foley")) or not fpath.is_file():
            sys.exit(f"--cue file must exist under assets/foley/: {fpart}")
        t0 = float(bits[0]); ln = float(bits[1]) if len(bits) > 1 and bits[1] else 1.5
        gain = float(bits[2]) if len(bits) > 2 and bits[2] else 0.5
        ms = int(t0 * 1000)
        inputs += ["-i", str(fpath)]
        fc.append(f"[{k}:a]atrim=0:{ln},volume={gain}{clean},afade=t=in:d=0.05,afade=t=out:st={max(ln-0.25,0):.2f}:d=0.25,"
                  f"adelay={ms}|{ms}[cue{j}]")
        labels.append(f"[cue{j}]"); k += 1
    if a.music:
        if not Path(a.music).expanduser().is_file():
            sys.exit(f"music file not found: {a.music}")
        inputs += ["-ss", str(a.music_start), "-t", f"{total+1}", "-i", str(Path(a.music).expanduser())]
        fc.append(f"[{k}:a]volume={a.music_db}dB,afade=t=in:d=1.5,afade=t=out:st={total-2.5:.2f}:d=2.5[mus]")
        labels.append("[mus]"); k += 1
    if labels:
        fc.append("".join(labels) + f"amix=inputs={len(labels)}:normalize=0:duration=first,atrim=0:{total:.2f},"
                  + ("loudnorm=I=-20:TP=-2:LRA=7[aout]" if a.asmr else "loudnorm=I=-16:TP=-1.5:LRA=11[aout]"))
        amap = ["-map", "[aout]", "-c:a", "aac", "-b:a", "160k"]
    cmd = ["ffmpeg", "-y", "-v", "error", *inputs, "-filter_complex", ";".join(fc), "-map", "[vout]", *amap,
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-t", f"{total:.2f}", a.out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr[-800:])
    print(f"built {a.out}: {total:.1f}s, {n} clips, sound={'recordings:' + ','.join(fo) if fo else 'none'}")


if __name__ == "__main__":
    main()
