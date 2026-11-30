#!/bin/sh
# Downloads the MediaPipe model files into public/models at image build time.
# If a download fails the app still starts: the browser falls back to Google's CDN,
# and if that is blocked too, camera features are disabled while voice keeps working.
set -u
DIR="$(dirname "$0")/../public/models"
BASE="https://storage.googleapis.com/mediapipe-models"
mkdir -p "$DIR"
get() {
  out="$DIR/$1"
  [ -s "$out" ] && { echo "have $1"; return 0; }
  wget -q -T 25 -O "$out" "$2" && [ -s "$out" ] && echo "downloaded $1" || { rm -f "$out"; echo "could not download $1 (will use CDN at runtime)"; }
}
get face_landmarker.task "$BASE/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
get gesture_recognizer.task "$BASE/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task"
exit 0
