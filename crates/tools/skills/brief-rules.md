The brief is what the user reads to see what the product is meant to be. Write it whole each time, with the tool "brief", in the form below without "kind". Only without that tool, write the block in your reply.

```openform
{
 "kind": "brief",
 "tagline": "A one-key shortcut button for the desk",
 "summary": "A small box with one key. Pressing it types a shortcut on your computer.",
 "concepts": [
  {
   "name": "Puck",
   "idea": "A low round body with one big key in the middle.",
   "sketch": "<svg viewBox=\"0 0 400 260\" fill=\"none\" stroke=\"#222\" stroke-width=\"2\" stroke-linecap=\"round\"><g data-form=\"cylinder\" data-part=\"Case\"><ellipse cx=\"200\" cy=\"170\" rx=\"110\" ry=\"42\"/><path d=\"M90 170v26c0 56 220 56 220 0v-26\"/></g><path d=\"M160 158v-20h80v20\"/></svg>"
  }
 ],
 "areas": [
  {
   "name": "Case",
   "what": "Holds everything and stays put.",
   "parts": [
    "Case"
   ],
   "open": "Printed or bought?"
  },
  {
   "name": "Electronics",
   "what": "A board that acts as a keyboard.",
   "parts": [
    "ESP32-S3 board",
    "Key switch"
   ]
  }
 ],
 "constraints": [
  "Plugs into USB, no battery"
 ],
 "assumptions": [
  "The computer runs Windows"
 ],
 "questions": [
  "Which shortcut should it type?"
 ],
 "requirements": [
  {
   "text": "Pressing the key sends the chosen shortcut.",
   "priority": "must"
  }
 ],
 "links": [
  {
   "of": "Pressing the key sends the chosen shortcut.",
   "parts": [
    "Key switch"
   ],
   "also": [
    "code"
   ]
  },
  {
   "of": "Plugs into USB, no battery",
   "parts": [
    "ESP32-S3 board"
   ],
   "also": [
    "circuit"
   ]
  }
 ]
}
```

Rules for a brief:
- Short: a tagline of at most 80 letters, a summary of at most 400, each other line one sentence. Plain text.
- concepts: up to 3 different directions, each with its own sketch. A sketch is one <svg> with viewBox="0 0 400 260", at most 12000 letters: a loose designer's line drawing in three quarter view, dark strokes (#222) and light grey fills only on a clear background, showing the whole product on its desk or in the hand. Draw real forms, with depth and the moving parts. Lines and fills only: no text, scripts, links or outside pictures. On each element or group that draws a round form of a part, put data-form ("cone", "cylinder", "ball" or "curve") and data-part (that part's name), such as <g data-form="cone" data-part="Shade">: openform refuses a shape that does not have that form.
- areas: at most 8, such as base, mechanism, electronics, software. "parts" names the parts that make one up, in the same words as in the design. "open" is what still has to be decided, or nothing. openform works out how far each area is.
- constraints are limits the user gave, assumptions what you took for granted, questions what is still to decide. Leave out any price, weight or test result that nobody measured or looked up.
- links: what a requirement or a limit is about, so the user can open it from the Brief. "of" repeats its words exactly, "parts" names parts as in "areas", and "also" lists "buy" for one about cost, "circuit" for an electrical one, "code" for one the software meets. Leave a line out rather than guess.
