// Words said outside the chat, for its message box. Nothing is sent until the user
// does. Kept until the chat is there to take them: it is drawn a moment after a
// project opens.
let waiting = "";
let listener: ((words: string) => void) | undefined;

export function say(words: string) {
  if (listener) listener(words);
  else waiting = words;
}

export function hearSaid(take: (words: string) => void) {
  listener = take;
  if (waiting) take(waiting);
  waiting = "";
  return () => {
    listener = undefined;
  };
}
