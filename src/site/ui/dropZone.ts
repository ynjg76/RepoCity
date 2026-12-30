import { create } from './dom';

/** Lets files be dropped anywhere on the page. Returns what is shown while one is held over it. */
export function createDropZone(openFile: (file: File) => void): HTMLElement {
  const element = create('div', 'drop-zone', create('p', '', 'Drop the history file to open it'));
  element.hidden = true;

  const holdsFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes('Files') === true;
  const hold = (event: DragEvent) => {
    if (!holdsFiles(event)) return;
    // Without this the browser would leave the page and open the file by itself.
    event.preventDefault();
    element.hidden = false;
  };
  addEventListener('dragenter', hold);
  addEventListener('dragover', hold);
  addEventListener('dragleave', ({ relatedTarget }) => {
    // It also happens between two elements, and then names the next one.
    if (relatedTarget === null) element.hidden = true;
  });
  addEventListener('drop', (event) => {
    if (!holdsFiles(event)) return;
    event.preventDefault();
    element.hidden = true;
    const file = event.dataTransfer?.files[0];
    if (file) openFile(file);
  });
  return element;
}
