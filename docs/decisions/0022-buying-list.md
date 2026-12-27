# 0022: The buying list

27 December 2026. Part of package 4.7, sourcing and assembly.

A project can hold `buying.json`: what to buy, where, at what price, and on which day that price was
read. An AI with web search writes it, or the user does. openform reads it and adds it up.

- **A file, not a record.** An AI program can write it today without openform in between, and it
  needs no new project format. The cost: nothing marks it out of date when a part changes. The
  screen takes each part's count from the project, and names every part that has no price.
- **Nothing in it is trusted.** A line without a price, a currency, a date or an https link is left
  out and said. openform does not open the links, and says so. It refuses a link to elsewhere and a
  file over 1 MB.
- **A missing price is never zero.** While anything is unpriced the total says "At least".
  Currencies are never converted or added together. Unknown delivery is named.
- **Personal or business** is chosen by the user and written in the file. For a business it can
  hold price breaks, smallest orders and ranged costs such as assembly, each with its source.
- **Buying stays with the user.** openform places no order.

The form is in `apps/desktop/src/buying/list.ts`, and the request that the user copies to their AI
shows it. Once openform runs AI programs itself, a button sends that request instead.
