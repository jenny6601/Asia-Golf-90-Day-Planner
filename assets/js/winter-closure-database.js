const DATABASE_URL = new URL("../../config/global/winter-closure-database.json", import.meta.url);
let databasePromise;

export async function loadWinterClosureDatabase() {
  if (!databasePromise) {
    databasePromise = fetch(DATABASE_URL)
      .then(response => {
        if (!response.ok) throw new Error("Winter closure database unavailable: " + response.status);
        return response.json();
      })
      .catch(error => {
        databasePromise = null;
        throw error;
      });
  }
  return databasePromise;
}

export function findWinterClosure(database, subregionId, date) {
  if (!database || !subregionId || !date) return null;
  return (database.activeClosures || []).find(record =>
    record.subregionId === subregionId &&
    record.status !== "cancelled" &&
    date >= record.startDate &&
    (!record.endDate || date <= record.endDate)
  ) || null;
}
