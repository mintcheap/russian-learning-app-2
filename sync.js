// Thin layer over Firebase: Google sign-in and four private lists per person.
import config from './config.js';

const V = '13.5.1', url = m => `https://www.gstatic.com/firebasejs/${V}/firebase-${m}.js`;

export async function openSync() {
  if (!config) return null;
  const [A, U, F] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(url(m))));
  const app = A.initializeApp(config), auth = U.getAuth(app);
  const db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  const col = (uid, list) => F.collection(db, 'users', uid, list);
  const asMap = snap => Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
  return {
    onUser: cb => U.onAuthStateChanged(auth, u => cb(u?.uid || null)),
    signIn: () => U.signInWithPopup(auth, new U.GoogleAuthProvider()),
    signOut: () => U.signOut(auth),
    fetch: async (uid, list) => asMap(await F.getDocsFromServer(col(uid, list))),
    watch: (uid, list, cb, fail) => F.onSnapshot(col(uid, list), snap => { if (!(snap.metadata.fromCache && snap.empty)) cb(asMap(snap)); }, fail),
    // Offline writes are kept by Firestore and sent later.
    write: (uid, list, id, value) => (value ? F.setDoc(F.doc(col(uid, list), id), value) : F.deleteDoc(F.doc(col(uid, list), id))),
  };
}
