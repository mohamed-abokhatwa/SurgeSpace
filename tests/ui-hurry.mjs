// Takes the answer there is as soon as the program offers it, like a user in a hurry: these tests look at the screens, not at the last decimal.
export const hurry = (p) => p.addInitScript(() => setInterval(() => document.querySelector('.run-foot .btn.primary')?.click(), 400));
