// Scope: Mount and tear down the lazy-loaded CodeMirror Markdown source editor chunk.
// Excludes: Draft autosave, preview rendering, and snapshot dialogs belong to workspace/draft.

import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
} from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  syntaxHighlighting,
  defaultHighlightStyle,
} from "@codemirror/language";

export function mount(
  parent: HTMLElement,
  doc: string,
  onChange: (text: string) => void,
): () => void {
  const nonce =
    document.querySelector<HTMLMetaElement>('meta[name="editor-style"]')
      ?.content ?? "";
  const view = new EditorView({
    parent,
    doc,
    extensions: [
      EditorView.cspNonce.of(nonce),
      EditorView.contentAttributes.of({ "aria-label": "Markdown source" }),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      lineNumbers(),
      highlightActiveLine(),
      markdown(),
      syntaxHighlighting(defaultHighlightStyle),
      EditorView.lineWrapping,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChange(update.state.doc.toString());
      }),
    ],
  });
  return () => view.destroy();
}
