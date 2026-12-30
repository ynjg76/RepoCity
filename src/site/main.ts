import './styles.css';
import { createApp } from './app';
import { loadCity } from './data/loadCity';
import { readHistory } from './data/readHistory';
import { createPage } from './ui/page';
import { createCityView } from './view/scene';

const main = document.querySelector('main')!;
const canvas = document.querySelector('canvas')!;
const view = createCityView(canvas);

const app = createApp({
  load: loadCity,
  readFile: (file) => readHistory(file.stream()),
  view,
  address: {
    read: () => location.hash,
    push: (hash) => history.pushState(null, '', hash || location.pathname + location.search),
    replace: (hash) => history.replaceState(null, '', hash),
  },
  createPage: (actions) => createPage(main, view.roofOnScreen, actions),
});

// Without WebGL, the view has already put a message in the place of the canvas.
if (!canvas.isConnected) app.stopDrawing();
canvas.addEventListener('webglcontextlost', app.stopDrawing);
// Unlike `hashchange`, this also tells of Back from an opened file to home: neither has a hash.
addEventListener('popstate', app.followAddress);
app.followAddress();
