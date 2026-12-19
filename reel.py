import json, sys, tempfile
from local_ai import analyze_frames, references
from pathlib import Path
import av
from PIL import Image

def analyze(source, folder, lookup=False):
    caption = ""
    if source.startswith("https://"):
        import yt_dlp
        options = dict(quiet=True, noplaylist=True, socket_timeout=18, retries=1,
                       format="best", max_filesize=200_000_000,
                       outtmpl=str(folder / "reel.%(ext)s"))
        with yt_dlp.YoutubeDL(options) as client:
            info = client.extract_info(source, download=True)
            video = Path(client.prepare_filename(info))
            caption = (info.get("description") or "")[:4000]
        if not video.exists():
            raise ValueError("No video retrieved. Supply a local MP4.")
    else:
        video = Path(source)
    with av.open(str(video), format="mov") as clip:
        length = (clip.duration or 0) / 1e6
        if not 0 < length <= 600:
            raise ValueError("Expected a short video up to ten minutes.")
        stream = clip.streams.video[0]
        frames = []
        for i in range(12):
            t = length * (i + .35) / 12
            clip.seek(int(t * 1e6))
            frame = next((f for f in clip.decode(stream) if f.time >= t), None)
            if frame:
                image = frame.to_image()
                image.thumbnail((360, 480))
                if not frames or frames[-1].tobytes() != image.tobytes():
                    frames.append(image)
        if not frames:
            raise ValueError("No readable frames.")
        columns = min(3, len(frames))
        sheet = Image.new("RGB", (360 * columns, 480 * ((len(frames)+columns-1)//columns)))
        for index, image in enumerate(frames):
            sheet.paste(image, ((index % columns)*360, (index // columns)*480))
        sheet.thumbnail((900, 1280))
        sheet.save(folder / "frames.jpg", quality=90)
        audio = bool(clip.streams.audio)
    speech = ""
    if audio:
        import whisper
        model = whisper.load_model("base", device="cpu")
        speech = model.transcribe(str(video), fp16=False, verbose=None)["text"]
    item = analyze_frames(folder / "frames.jpg", speech, caption)
    item["speech"] = speech
    item["brief"] = "Local AI summary · Qwen3-VL 2B · Unverified\n\n" + item["brief"]
    if lookup:
        item["brief"] += "\n\n## Related sources · possible matches\n\n" + references(item["topic"].strip(), item["brief"])
    else:
        item["brief"] += "\n\nPublic source lookup was off."
    return item

try:
    job = json.loads(sys.stdin.buffer.read())
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(analyze(job["source"], Path(tmp), job.get("lookup") is True)))
except Exception as error:
    print(json.dumps({"error":str(error)[:550]}))



