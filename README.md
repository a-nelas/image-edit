# image-edit

A browser-only image editor for unusual patterns. Images never leave your
machine; everything renders locally in a Web Worker.

## Effects

- **Misprint**: turns an image into an inkjet print gone wrong. You get
  print-head passes separated by bare paper, smeared and dragged ink, dry
  cartridges that sputter back to life, cyan running dry across the page
  (blue on one side, pink on the other), clogged and over-firing nozzles,
  channels out of register, stochastic ink grain, overspray, and textured
  paper. Presets: *Dying printer*, *Tired office printer*, *Out of cyan*,
  *Magenta only*, *Stride error* (every pass prints a squeezed copy of the
  whole image), *Total failure*, *Head crash*, *Ghost pass*.

## Use it

Open an image with the button, or drop or paste one. Move the sliders, or press
**Surprise me**. **Compare** shows a before/after split. Double-click a slider
label to reset that slider. **Download PNG** renders at full resolution
(longest side capped at 4096 px).

## Run locally

ES modules need a web server (opening `index.html` from disk won't work):

```sh
python -m http.server 8000
```

Then open <http://localhost:8000>.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository on the `main` branch.
2. Open the repository's **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The workflow in `.github/workflows/pages.yml` publishes the site on every push to `main`.

## Adding an effect

Create `js/effects/<name>.js` that default-exports:

```js
export default {
  id: 'my-effect',
  name: 'My Effect',
  tagline: 'One line about it.',
  params: [ /* see js/effects/index.js for the schema */ ],
  presets: [{ name: 'Default', values: {} }],
  render(imageData, params) { /* return a new ImageData */ },
};
```

Then add it to the list in `js/effects/index.js`. The UI builds the controls
for it from `params`. The preview renders small and the download renders large,
so scale pixel distances by the image size and use the seed for every random
choice.

## Credits

The template image `assets/template.jpg`, "Male eastern bluebird", is by the
U.S. Fish and Wildlife Service (Southeast Region). As a work of the U.S. federal
government it is in the public domain. Source: [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Male_eastern_bluebird_(12815469403).jpg).
