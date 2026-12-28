// SyncCard is mounted on several screens at once (Courses, Explore, ...) and
// every card starts syncing when the internet returns. Without a shared queue
// two cards read the same stored result and submit it twice.
let last = Promise.resolve();

/** Runs task after every earlier task has settled. Resolves with its result. */
export const runExclusive = (task) => {
  const run = last.then(task);
  last = run.catch(() => {});
  return run;
};
