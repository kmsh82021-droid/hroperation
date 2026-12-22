'use server'

// ============================================================
// Privacy Guard: Personal Diary entries are strictly stored in
// each user's local browser storage (localStorage). Zivic Nexus
// does not collect, store, or process diary contents on company
// servers or databases.
// ============================================================

export async function updateDiaryEntry(): Promise<{ success: boolean; error?: string }> {
  return {
    success: false,
    error: 'Diary entries are stored exclusively in browser local storage and are not saved on company servers.',
  }
}

export async function deleteDiaryEntry(): Promise<{ success: boolean; error?: string }> {
  return {
    success: false,
    error: 'Diary entries are stored exclusively in browser local storage and are not saved on company servers.',
  }
}
