"""
Does the Android app back up by itself? Runs against an emulator or a phone
with adb, and a debug build made with -Psite=http://localhost:8787:

    python3 android/test/background.py path/to/app-debug.apk [path/to/app-release.apk] [--only=doze]

A small server stands in for the web app (app/index.html). It notes what the
page does, so each step can check that work went on without anybody touching
the phone: app closed, screen off, Doze, no network, after a restart.
"""

import functools
import hashlib
import http.server
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import threading
import time

PACKAGE = "com.shojashapta.shinduk.debug"
PORT = 8787
HERE = pathlib.Path(__file__).parent
CAMERA = "/sdcard/DCIM/Camera"
LONG_RUN = int(os.environ.get("LONG_RUN_SECONDS", "720"))

notes = []
plan = {"seconds": 3, "chargingOnly": False, "changes": False, "storage": False, "scan": False}
results = []


class Server(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        notes.append({"at": time.time(), **body})
        if body["what"] not in ("tick",):
            print("   page:", json.dumps(body)[:300], flush=True)
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path == "/plan":
            data = json.dumps(plan).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()

    def log_message(self, *_):
        pass


def adb(*args, check=True, timeout=120):
    out = subprocess.run(["adb", *args], capture_output=True, text=True, timeout=timeout)
    if check and out.returncode:
        raise RuntimeError(f"adb {' '.join(args)}: {out.stdout}{out.stderr}")
    return out.stdout.strip()


def shell(command, check=True):
    return adb("shell", command, check=check)


def wait_for(test, seconds, what):
    end = time.time() + seconds
    while time.time() < end:
        found = test()
        if found:
            return found
        time.sleep(1)
    raise TimeoutError(f"Waited {seconds} s for: {what}")


def noted(what, since, **fields):
    return [
        n for n in notes if n["what"] == what and n["at"] >= since and all(n.get(k) == v for k, v in fields.items())
    ]


def tap(pattern, seconds=30, needed=True):
    """Presses the button whose words match."""
    end = time.time() + seconds
    while time.time() < end:
        shell("uiautomator dump /sdcard/window.xml", check=False)
        screen = shell("cat /sdcard/window.xml", check=False)
        for node in re.findall(r"<node [^>]*>", screen):
            words = re.search(r'text="([^"]*)"', node)
            bounds = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node)
            if words and bounds and re.fullmatch(pattern, words[1], re.I) and 'enabled="true"' in node:
                x1, y1, x2, y2 = map(int, bounds.groups())
                shell(f"input tap {(x1 + x2) // 2} {(y1 + y2) // 2}")
                return True
        time.sleep(1)
    if needed:
        raise TimeoutError(f"No button like {pattern!r} on the screen")
    return False


def put(name, size, into=CAMERA):
    """A new file, in the camera folder unless told otherwise; returns its SHA-256."""
    data = os.urandom(size)
    with tempfile.TemporaryDirectory() as folder:
        file = pathlib.Path(folder, name)
        file.write_bytes(data)
        adb("push", str(file), f"{into}/{name}")
    # A camera adds its picture to Android's media index; a file pushed by adb isn't in it until it is scanned.
    shell(f"am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://{into}/{name}")
    time.sleep(2)
    row = shell(f"content query --uri content://media/external/file --projection _id --where \"_display_name='{name}'\"", check=False)
    print("    in the media index:", row, flush=True)
    return hashlib.sha256(data).hexdigest()


def close_app():
    """Home, then out of memory, as Android does to apps nobody looks at."""
    shell("input keyevent KEYCODE_HOME")
    end = time.time() + 60
    while time.time() < end:
        time.sleep(2)
        shell(f"am kill {PACKAGE}", check=False)
        if not shell(f"pidof {PACKAGE}", check=False):
            return
    raise TimeoutError("The app wouldn't close")


def explain():
    """What the app logged, and what Android is waiting for before it runs the app's work."""
    log = adb("logcat", "-d", "-s", "Shinduk:*", "AndroidRuntime:E", check=False)
    # What went wrong, without the long way there.
    print("\n".join([line for line in log.splitlines() if "\tat " not in line][-60:]))
    print(log[-3000:])
    jobs = shell(f"dumpsys jobscheduler {PACKAGE}", check=False)
    blocks = re.findall(r"^  JOB .*\n(?:    .*\n)*", jobs, re.M)
    ours = [b for b in blocks if PACKAGE in b]
    print(f"{len(ours)} jobs", *(b[:2500] for b in ours), sep="\n", flush=True)


def longest_gap(ticks):
    return max((b["at"] - a["at"] for a, b in zip(ticks, ticks[1:])), default=0)


def step(name):
    def wrap(run):
        @functools.wraps(run)
        def inner():
            print(f"\n== {name}", flush=True)
            try:
                detail = run()
                results.append((True, name, detail or ""))
            except Exception as error:  # noqa: BLE001 - every step reports, then the next one runs
                results.append((False, name, f"{type(error).__name__}: {error}"))
                explain()
            print("  ", results[-1], flush=True)

        return inner

    return wrap


@step("Choose a folder, read it, save a file")
def choose():
    since = time.time()
    first = put("first.bin", 1_300_000)
    adb("push", str(HERE / "photo.jpg"), f"{CAMERA}/photo.jpg")
    shell(f"am start -W -n {PACKAGE}/com.shojashapta.shinduk.MainActivity")
    wait_for(lambda: noted("opened", since), 90, "the page to open")
    wait_for(lambda: noted("worker", since, ok=True), 30, "a service worker to start")
    tap("use this folder", 60)
    tap("allow", 20)
    tap("allow", 15, needed=False)  # Notifications, Android 13 and later.
    got = wait_for(lambda: noted("file", since, path="Camera/first.bin"), 60, "the file to be read")[0]
    assert got["read"] == first, "pieces don't add up to the file"
    wait_for(lambda: noted("saved", since), 60, "a file to be saved")
    assert shell("cat /sdcard/Download/Shinduk/saved.txt") == "hello"
    photo = noted("file", since, path="Camera/photo.jpg")[0]
    assert photo["info"].get("width") and photo["info"].get("thumb"), f"no facts about the photo: {photo}"
    return f"photo: {photo['info']}"


@step("App closed: a new photo starts a backup by itself")
def closed():
    time.sleep(15)  # The backup that started while the app was open ends first.
    close_app()
    since = time.time()
    sha = put("second.bin", 700_000)
    got = wait_for(lambda: noted("file", since, path="Camera/second.bin"), 420, "the new file to be seen")[0]
    assert got["read"] == sha
    wait_for(lambda: noted("finished", since), 60, "the backup to end")
    return f"seen after {got['at'] - since:.0f} s"


def said(pattern):
    """What the app logged since the log was last cleared."""
    return re.findall(pattern, adb("logcat", "-d", "-s", "Shinduk:*", check=False))


@step("Nothing new in the folder: the page stays closed")
def quiet():
    time.sleep(15)
    since = time.time()
    shell(f"mkdir -p {CAMERA}/many && cd {CAMERA}/many && for i in $(seq 1 2000); do echo $i > $i.txt; done")
    put("last.bin", 1000)
    end = wait_for(lambda: [n for n in noted("finished", since) if n["count"] > 2000], 900, "the page to see them all")
    print("    files:", end[0]["count"], flush=True)
    time.sleep(30)
    close_app()
    shell("mkdir -p /sdcard/Pictures")
    for n in range(3):
        shell("logcat -c", check=False)
        since = time.time()
        put(f"outside{n}.bin", 1000, "/sdcard/Pictures")
        wait_for(lambda: said("page stays closed|Backup ends"), 420, "the app to look")
        # Files that came in while the last backup was looking are rightly looked at once more.
        if not said("Backup starts"):
            break
        print("    one more backup first", flush=True)
    else:
        raise AssertionError("the page is opened every time for files outside the folder")
    time.sleep(20)
    assert not noted("opened", since), "the page was opened for a file outside the folder"
    looks = said(r"Looked at (\d+) files in (\d+) ms")
    assert looks and int(looks[0][0]) > 2000, f"it looked at: {looks}"
    put("inside.bin", 1000)
    wait_for(lambda: noted("file", since, path="Camera/inside.bin"), 420, "the new file to be seen")
    return f"looks (files, ms): {looks}"


@step(f"Screen off and Doze: {LONG_RUN} s of work without a break")
def doze():
    time.sleep(20)
    close_app()
    plan["seconds"] = LONG_RUN
    since = time.time()
    put("third.bin", 1000)
    wait_for(lambda: noted("tick", since), 420, "work to begin")
    shell("input keyevent KEYCODE_SLEEP")
    time.sleep(30)
    shell("dumpsys battery unplug")
    print("   ", shell("dumpsys deviceidle force-idle", check=False), flush=True)
    try:
        wait_for(lambda: noted("finished", since), LONG_RUN + 180, "the long backup to end")
    finally:
        plan["seconds"] = 3
        shell("dumpsys deviceidle unforce", check=False)
        shell("dumpsys battery reset", check=False)
        shell("input keyevent KEYCODE_WAKEUP")
    ticks = noted("tick", since)
    gap = longest_gap(ticks)
    runs = len({t["page"] for t in ticks})
    assert gap < 20 and runs == 1, f"{runs} runs, longest pause {gap:.0f} s"
    return f"{len(ticks)} ticks, longest pause {gap:.1f} s"


@step("The page's process is killed in the middle: the backup goes on in a new page")
def killed():
    time.sleep(20)
    close_app()
    plan["seconds"] = 120
    since = time.time()
    put("killed.bin", 1000)
    wait_for(lambda: noted("tick", since), 420, "work to begin")
    first = noted("tick", since)[0]["page"]
    try:
        adb("root")
        time.sleep(5)
        adb("wait-for-device")
        adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}")
        pids = shell("pgrep -f sandboxed_process", check=False).split()
        assert pids, "no page process to kill"
        plan["seconds"] = 3
        dead = time.time()
        shell("kill -9 " + " ".join(pids))
        got = wait_for(
            lambda: [n for n in noted("finished", dead) if n["page"] != first], 120, "a new page to do the backup"
        )[0]
    finally:
        plan["seconds"] = 3
    return f"done {got['at'] - dead:.0f} s after the page was killed"


def in_front():
    """Is Shinduk the app on the screen?"""
    return PACKAGE in shell("dumpsys activity activities | grep -E 'ResumedActivity|topResumed'", check=False)


@step("Back closes what is open on the page first, then leaves the app")
def back():
    time.sleep(10)
    since = time.time()
    shell(f"am start -W -n {PACKAGE}/com.shojashapta.shinduk.MainActivity")
    wait_for(in_front, 60, "the app to be on the screen")
    time.sleep(10)
    shell("input keyevent KEYCODE_BACK")
    wait_for(lambda: noted("back", since, answer="closed"), 20, "the page to be asked")
    time.sleep(3)
    assert in_front(), "it left the app although the page closed something"
    shell("input keyevent KEYCODE_BACK")
    wait_for(lambda: not in_front(), 20, "the app to go away")


@step("Network lost: stops, and carries on by itself")
def network():
    time.sleep(20)
    close_app()
    plan["seconds"] = 90
    since = time.time()
    put("fourth.bin", 1000)
    wait_for(lambda: noted("tick", since), 420, "work to begin")
    shell("svc wifi disable; svc data disable")
    time.sleep(30)
    lost = time.time()
    time.sleep(20)
    quiet = len(noted("tick", lost))
    plan["seconds"] = 3
    back = time.time()
    shell("svc wifi enable; svc data enable")
    again = wait_for(lambda: noted("finished", back), 420, "the backup to carry on")[0]
    assert quiet == 0, f"still working without a network ({quiet} ticks)"
    return f"carried on {again['at'] - back:.0f} s after the network came back"


@step("Only while charging: waits for the charger, then starts by itself")
def charging():
    time.sleep(20)
    plan["chargingOnly"] = True
    since = time.time()
    put("plugged.bin", 1000)
    # The page passes the wish on; from the next backup on it counts.
    wait_for(lambda: noted("finished", since), 420, "the page to ask for it")
    time.sleep(20)
    close_app()
    try:
        # "unplug" leaves the status at charging, which is what WorkManager goes by; a real phone changes both.
        shell("dumpsys battery unplug; dumpsys battery set status 3")
        time.sleep(5)
        since = time.time()
        put("unplugged.bin", 1000)
        time.sleep(240)
        assert not noted("opened", since), "it started without a charger"
        back = time.time()
        shell("dumpsys battery set ac 1; dumpsys battery set status 2")
        got = wait_for(lambda: noted("file", back, path="Camera/unplugged.bin"), 420, "the backup to start")[0]
        assert noted("power", back)[0]["charging"], "the page doesn't see the charger"
    finally:
        plan["chargingOnly"] = False
        shell("dumpsys battery reset", check=False)
    return f"started {got['at'] - back:.0f} s after the charger came"


@step("Files are put back and deleted, only after a yes")
def changes():
    time.sleep(20)
    # As after a restart: the right to write that came with choosing the folder ended with the window.
    shell(f"am force-stop {PACKAGE}")
    plan["changes"] = True
    since = time.time()
    shell(f"am start -W -n {PACKAGE}/com.shojashapta.shinduk.MainActivity")
    try:
        tap("allow", 120)  # Ours: may files be deleted?
        tap("use this folder", 60)
        tap("allow", 20)
        done = wait_for(lambda: noted("changed", since) or noted("error", since), 120, "the page to change files")[0]
    finally:
        plan["changes"] = False
        picture("changes.png")
    assert done["what"] == "changed", done
    assert done["before"] == "NotAllowedError", f"changed without asking: {done}"
    assert done["wrongSize"] == "NotFoundError", f"deleted a file that isn't the one: {done}"
    assert shell(f"cat '{CAMERA}/../Back/Eid/new.txt'") == "hello"
    assert shell(f"ls {CAMERA}/../Back/Eid") == "new.txt", "something was left behind"
    assert "No such file" in shell(f"ls {CAMERA}/first.bin 2>&1", check=False), "the file is still there"
    assert "photo.jpg" in shell(f"ls {CAMERA}"), "another file went too"


@step("The whole phone: All files access, a ticked folder, read again when it changes")
def storage():
    time.sleep(20)
    shell(f"am force-stop {PACKAGE}")
    pictures = "/sdcard/Pictures/Whole"
    shell(f"mkdir -p {pictures}")
    first = put("whole1.bin", 900_000, into=pictures)
    # What the switch in Settings does.
    shell(f"appops set --uid {PACKAGE} MANAGE_EXTERNAL_STORAGE allow")
    plan["storage"] = True
    since = time.time()
    try:
        shell(f"am start -W -n {PACKAGE}/com.shojashapta.shinduk.MainActivity")
        said_ = wait_for(lambda: noted("phone", since) or noted("error", since), 120, "the page to tick a folder")[0]
    finally:
        plan["storage"] = False
    assert said_["what"] == "phone", said_
    assert said_["storage"]["allowed"], f"no All files access: {said_}"
    assert "pictures" in said_["keys"], said_
    assert said_["outside"] == "NotAllowedError", f"read outside the ticked folder: {said_}"
    # Put back into a ticked folder: only after a yes, whole, and with nothing left behind.
    assert said_["refused"] == "NotAllowedError", f"changed without asking: {said_}"
    assert shell(f"cat {pictures}/../Back/new.txt") == "hello"
    assert shell(f"ls {pictures}/../Back") == "new.txt", "something was left behind"
    got = wait_for(lambda: noted("file", since, path="Whole/whole1.bin"), 60, "the file to be read")[0]
    assert got["read"] == first and got["hash"], got
    # Closed again: a new file in the ticked folder starts a backup by itself.
    time.sleep(15)
    close_app()
    since = time.time()
    second = put("whole2.bin", 500_000, into=pictures)
    got = wait_for(lambda: noted("file", since, path="Whole/whole2.bin"), 420, "the new file to be seen")[0]
    assert got["read"] == second
    return f"seen after {got['at'] - since:.0f} s"


def share_from_another_app(uris, kind="*/*"):
    """As another app's share sheet does; adb stands in for that app."""
    many = len(uris) > 1
    action = "android.intent.action.SEND_MULTIPLE" if many else "android.intent.action.SEND"
    # Android hands on the right to read what an app shares; for adb it does so only with an intent's own data.
    extra = (
        f"--eua android.intent.extra.STREAM {','.join(uris)}"
        if many
        else f"-d {uris[0]} --eu android.intent.extra.STREAM {uris[0]}"
    )
    print("   ", shell(
        f"am start -W -a {action} -t '{kind}' {extra} --grant-read-uri-permission"
        f" -n {PACKAGE}/com.shojashapta.shinduk.MainActivity"
    ), flush=True)


def media_uri(name):
    row = shell(f"content query --uri content://media/external/file --projection _id --where \"_display_name='{name}'\"")
    return f"content://media/external/file/{re.search(r'_id=([0-9]+)', row)[1]}"


@step("Shared from another app: taken in, app closed or open, and never a file of its own")
def share():
    time.sleep(15)
    close_app()
    sha = put("letter.pdf", 2_300_000, into="/sdcard/Download")
    since = time.time()
    share_from_another_app([media_uri("letter.pdf")], "application/pdf")
    got = wait_for(lambda: noted("shared", since), 120, "the shared file to reach the page")[0]
    assert got["read"] == sha and got["name"] == "letter.pdf" and got["type"] == "application/pdf", got
    done = wait_for(lambda: noted("inbox", since, count=1), 30, "the inbox to be emptied")[0]
    assert done["left"] == 0 and done["outside"] == "NotAllowedError", done

    # Open already, two at once. adb can't hand on the right to read both, so the app may read all files here.
    shell(f"appops set --uid {PACKAGE} MANAGE_EXTERNAL_STORAGE allow")
    one, two = put("one.bin", 300_000, into="/sdcard/Download"), put("two.bin", 400_000, into="/sdcard/Download")
    since = time.time()
    share_from_another_app([media_uri("one.bin"), media_uri("two.bin")])
    wait_for(lambda: len(noted("shared", since)) == 2, 60, "both files to reach the page")
    assert {n["read"] for n in noted("shared", since)} == {one, two}

    # Another app names a file that is Shinduk's own.
    since = time.time()
    share_from_another_app([f"content://{PACKAGE}.files/shared/1/secret.txt"])
    wait_for(lambda: noted("inbox", since), 60, "the page to look")
    assert not noted("shared", since), "it took in a file of its own"
    assert said("Not another app's file"), "it was refused for another reason"


@step("The document scanner opens, or says it can't")
def scan():
    time.sleep(15)
    shell(f"am force-stop {PACKAGE}")
    shell("logcat -c", check=False)
    plan["scan"] = True
    since = time.time()
    try:
        shell(f"am start -W -n {PACKAGE}/com.shojashapta.shinduk.MainActivity")
        can = wait_for(lambda: noted("canScan", since), 120, "the page to ask")[0]["can"]
        if not can:
            return "this phone has no scanner"
        # Google Play services fetches it the first time; an emulator may not be given it.
        end = time.time() + 90
        while time.time() < end and not noted("scanned", since) and in_front():
            time.sleep(2)
        time.sleep(15)
        picture("scan.png")
        front = shell("dumpsys activity activities | grep -E 'ResumedActivity|topResumed'", check=False)
        answer = noted("scanned", since)
        if not answer:
            shell("input keyevent KEYCODE_BACK")
            time.sleep(3)
            tap("discard|ok|exit", 5, needed=False)
            answer = wait_for(lambda: noted("scanned", since), 60, "the page to hear that it was closed")
        crash = adb("logcat", "-d", "-s", "AndroidRuntime:E", check=False)
        assert "FATAL" not in crash, crash[-1500:]
        why = ""
        if "error" in answer[0]:
            log = adb("logcat", "-d", "-s", "Shinduk:W", check=False)
            why = " | ".join(line for line in log.splitlines() if "\tat " not in line)[-1500:]
            # Google's own refusal (an emulator without its module) is fine; a mistake of ours isn't.
            assert "MlKitException" in why, why
        return f"on the screen: {front.strip()[:200]}; answer: {answer[0]}; {why}"
    finally:
        plan["scan"] = False


@step("Not allowed to run unrestricted: still backs up")
def restricted():
    time.sleep(20)
    shell(f"cmd deviceidle whitelist -{PACKAGE}")
    try:
        close_app()
        since = time.time()
        put("fifth.bin", 1000)
        got = wait_for(lambda: noted("file", since, path="Camera/fifth.bin"), 600, "the new file to be seen")[0]
    finally:
        shell(f"cmd deviceidle whitelist +{PACKAGE}")
    return f"seen after {got['at'] - since:.0f} s"


@step("Phone restarted: backs up without opening the app")
def restart():
    time.sleep(30)  # Android writes the access to a new folder to disk some seconds after it was given.
    adb("reboot")
    time.sleep(20)
    adb("wait-for-device", timeout=300)
    wait_for(lambda: shell("getprop sys.boot_completed", check=False) == "1", 300, "the phone to start")
    time.sleep(20)
    adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}")
    shell("input keyevent 82", check=False)
    since = time.time()
    put("sixth.bin", 1000)
    got = wait_for(lambda: noted("file", since, path="Camera/sixth.bin"), 600, "the new file to be seen")[0]
    return f"seen after {got['at'] - since:.0f} s"


def release(apk):
    """The shrunk and signed build opens the live site and stays up."""

    @step("The release build opens")
    def run():
        package = PACKAGE.removesuffix(".debug")
        adb("install", "-r", apk, timeout=300)
        shell("logcat -c", check=False)
        shell(f"am start -W -n {package}/com.shojashapta.shinduk.MainActivity")
        time.sleep(40)
        picture("release.png")
        crash = adb("logcat", "-d", "-s", "AndroidRuntime:E", "Shinduk:W")
        assert shell(f"pidof {package}", check=False), f"it closed: {crash[-1500:]}"
        assert "FATAL" not in crash and "didn't open" not in crash, crash[-1500:]

    run()


def picture(name):
    shell("screencap -p /sdcard/screen.png", check=False)
    adb("pull", "/sdcard/screen.png", name, check=False)


def main():
    handler = functools.partial(Server, directory=str(HERE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    adb("wait-for-device")
    shell("settings put global window_animation_scale 0; settings put global transition_animation_scale 0")
    # A slow emulator's own "isn't responding" windows would cover the app.
    shell("settings put global hide_error_dialogs 1")
    adb("install", "-r", sys.argv[1], timeout=300)
    adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}")
    shell(f"cmd deviceidle whitelist +{PACKAGE}")
    # Android says it has started before its shared storage takes files.
    writable = f"mkdir -p {CAMERA} && touch {CAMERA}/.try && sleep 3 && rm {CAMERA}/.try && echo writable"
    wait_for(lambda: shell(writable, check=False).endswith("writable"), 120, "the shared storage")
    print("WebView:", shell("dumpsys webviewupdate | grep -i 'current webview package'", check=False))
    only = next((a.removeprefix("--only=") for a in sys.argv if a.startswith("--only=")), None)
    apks = [a for a in sys.argv[1:] if a.endswith(".apk")]
    steps = {"closed": closed, "quiet": quiet, "doze": doze, "killed": killed, "network": network, "charging": charging, "changes": changes, "storage": storage, "share": share, "scan": scan, "back": back, "restricted": restricted, "restart": restart}
    if len(apks) > 1:
        steps["release"] = functools.partial(release, apks[1])
    choose()
    if results[0][0]:
        for name, run in steps.items():
            if only in (None, name):
                run()
    print("\n== Results")
    for ok, name, detail in results:
        print("PASS" if ok else "FAIL", "|", name, "|", detail)
    if not all(ok for ok, _, _ in results):
        picture("screen.png")
        sys.exit(1)


main()
