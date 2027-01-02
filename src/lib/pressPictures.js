// Pictures of the fictional demo, for the press kit and the home page:
// computers at 1280 by 800 and phones at 390 by 844 CSS pixels, each saved as
// src/assets/press/<file>.png and <file>@2x.png. A picture shows once both of
// its files are there, so a page never holds an empty frame.
const FILES = import.meta.glob("../assets/press/*.png", { eager: true, query: "?url", import: "default" });

export const PRESS_PICTURES = Object.freeze([
  { key: "organizingOps", file: "organizing-operations-desktop", width: 1280, height: 800 },
  { key: "committeeDesk", file: "committee-desk-desktop", width: 1280, height: 800 },
  { key: "workerHome", file: "worker-home-phone", width: 390, height: 844 },
  { key: "voting", file: "ballot-phone", width: 390, height: 844 },
  { key: "rights", file: "rights-phone", width: 390, height: 844 },
  { key: "myWork", file: "my-work-phone", width: 390, height: 844 },
]);

export function pressPictures(files = FILES) {
  return PRESS_PICTURES
    .map((picture) => ({ ...picture, src: files[`../assets/press/${picture.file}.png`], src2x: files[`../assets/press/${picture.file}@2x.png`] }))
    .filter((picture) => picture.src && picture.src2x);
}
