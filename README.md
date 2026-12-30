# Russian learning app 2

A small web app for learning Russian from zero, about 15 minutes a day. You hear a word, say it, recall it, then build sentences with it.

**Open it: https://mintcheap.github.io/russian-learning-app-2/**

- 28 lessons with 230 words and phrases: first words, food, city and nature, travel
- Spaced review after 1, 3, 7, 16 and 35 days
- Real talk: 36 everyday spoken words, each with its moment, tone and an example to act out
- Listening stories, scripted role-plays and typing on a Russian keyboard
- Speech checking in browsers that support it (Chrome, Edge, Safari)

## How it works

Plain HTML, CSS and JavaScript with no build step. Audio comes from the Russian voice on your device or in your browser. Speech checking uses the browser's own recognition, which may send audio to the browser's maker.

Progress is saved in the browser. With Firebase set up, signing in with Google syncs it between devices.

## Run it

```
python -m http.server 8123
```

Then open http://localhost:8123.

Run the tests with `node --test`.

## Set up syncing

1. Create a Firebase project, add a web app and turn on Google sign-in.
2. Create a Firestore database and publish the rules in `firestore.rules`.
3. In Authentication settings, add your site's address to the authorised domains.
4. Put the web app's settings in `config.js`: `export default { apiKey: '…', … };`
