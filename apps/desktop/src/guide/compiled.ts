// An agent is told not to say whether a program compiled. This holds it to that:
// openform knows what it built, and says so under a reply that claims otherwise.

const CLAIM = /\b(compiled|compiles|builds? (cleanly|fine|successfully|without errors?)|built successfully)\b/i;
/** Words that make the sentence say that it has not been built, or will be. */
const NOT =
  /\b(not|no|never|nothing|unable|untested|unless|until|once|before|after you|if|when|whether|will|should|cannot)\b|n['’]t\b/i;

/** Whether the words say that a program compiled. Code in the reply is not words. */
export const claimsCompiled = (text: string) =>
  text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split(/(?<=[.!?:;])\s+|\n+/)
    .some((sentence) => {
      const claim = CLAIM.exec(sentence);
      // "Compiles with no warnings" is a claim, so only what comes before it can take it back.
      return claim !== null && !NOT.test(sentence.slice(0, claim.index));
    });
