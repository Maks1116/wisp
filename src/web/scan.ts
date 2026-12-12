type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = { new (opts: { formats: string[] }): Detector };

const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/** Whether this browser can read a QR code from the camera itself, with no library. */
export const canScan = () => !!detectorClass() && !!navigator.mediaDevices?.getUserMedia;

/** Reads QR codes from the back camera into `video` until one holds a ticket or `stop` is called. */
export async function scanTicket(video: HTMLVideoElement, found: (text: string) => boolean): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  const detector = new (detectorClass()!)({ formats: ["qr_code"] });
  let on = true;
  const stop = () => {
    on = false;
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  video.srcObject = stream;
  await video.play();
  void (async () => {
    while (on) {
      const codes = await detector.detect(video).catch(() => []);
      if (codes.some((c) => found(c.rawValue))) return stop();
      await new Promise((r) => setTimeout(r, 250));
    }
  })();
  return stop;
}
