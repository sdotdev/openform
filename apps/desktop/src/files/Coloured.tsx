// The colours of the open file. Loaded only when a file in a known language is read.

import { createCssVariablesTheme } from "shiki/core";
import { SyntaxHighlighter } from "@/components/assistant-ui/elements/shiki-highlighter";

// Every colour is a CSS variable of openform, so light and dark follow the app.
const theme = createCssVariablesTheme({ name: "openform", variablePrefix: "--shiki-", fontStyle: false });

type Props = { code: string; language: string; wrap?: boolean };

export default function Coloured({ code, language, wrap }: Props) {
  return (
    <SyntaxHighlighter
      code={code}
      language={language}
      theme={theme}
      delay={0}
      // The box and its ground belong to the screen around it.
      className={`min-w-0 [&_pre]:m-0! [&_pre]:overflow-visible! [&_pre]:rounded-none! [&_pre]:border-0! [&_pre]:bg-transparent! [&_pre]:p-0! [&_pre]:text-xs! [&_pre]:leading-5! ${wrap ? "[&_pre]:break-words [&_pre]:whitespace-pre-wrap!" : "[&_pre]:whitespace-pre"}`}
    />
  );
}
