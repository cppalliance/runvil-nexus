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
  change: (s: string) => void,
) {
  const view = new EditorView({
    parent,
    doc,
    extensions: [
      EditorView.cspNonce.of(
        document.querySelector<HTMLMetaElement>('meta[name="editor-style"]')!
          .content,
      ),
      EditorView.contentAttributes.of({ "aria-label": "Markdown source" }),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      lineNumbers(),
      highlightActiveLine(),
      markdown(),
      syntaxHighlighting(defaultHighlightStyle),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) change(u.state.doc.toString());
      }),
    ],
  });
  return () => view.destroy();
}
