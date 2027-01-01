import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCl1DY_TB8Jzlud5AfMtUpQZE1-kxib1_s",
  authDomain: "dayline-personal-7b05f.firebaseapp.com",
  projectId: "dayline-personal-7b05f",
  storageBucket: "dayline-personal-7b05f.firebasestorage.app",
  messagingSenderId: "631551445367",
  appId: "1:631551445367:web:ee271c9e7929cc5f1db972"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let unsubscribeTasks = null;

async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  await signInAnonymously(auth);
  return auth.currentUser;
}

async function waitForUser() {
  if (auth.currentUser) return auth.currentUser;
  return new Promise((resolve, reject) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      if (user) resolve(user);
      else reject(new Error("Firebase authentication failed"));
    });
  });
}

async function startCloud(callback) {
  try {
    await ensureSignedIn();
    currentUser = await waitForUser();
  } catch (_) {
    if (callback) callback({ connected: false, uid: null, tasks: null });
    return;
  }

  const tasksRef = collection(db, "users", currentUser.uid, "tasks");
  unsubscribeTasks = onSnapshot(tasksRef, (snapshot) => {
    const tasks = snapshot.docs.map((taskDoc) => ({ id: taskDoc.id, ...taskDoc.data() }));
    if (callback) callback({ connected: true, uid: currentUser.uid, tasks });
  }, () => {
    if (callback) callback({ connected: false, uid: currentUser.uid, tasks: null });
  });
}

async function saveTask(task) {
  const user = await waitForUser();
  await setDoc(doc(db, "users", user.uid, "tasks", task.id), task, { merge: true });
}

async function saveAllTasks(tasks) {
  const user = await waitForUser();
  const batch = writeBatch(db);
  const tasksRef = collection(db, "users", user.uid, "tasks");
  const existing = await getDocs(tasksRef);
  existing.docs.forEach((taskDoc) => batch.delete(taskDoc.ref));
  tasks.forEach((task) => batch.set(doc(db, "users", user.uid, "tasks", task.id), task));
  await batch.commit();
}

async function removeTask(taskId) {
  const user = await waitForUser();
  await deleteDoc(doc(db, "users", user.uid, "tasks", taskId));
}

async function saveProfile(profile) {
  const user = await waitForUser();
  await setDoc(doc(db, "users", user.uid, "profile"), profile, { merge: true });
}

async function getProfile() {
  const user = await waitForUser();
  const snapshot = await getDoc(doc(db, "users", user.uid, "profile"));
  return snapshot.exists() ? snapshot.data() : null;
}

window.DaylineCloud = {
  start: startCloud,
  saveTask,
  saveAllTasks,
  removeTask,
  saveProfile,
  getProfile
};
