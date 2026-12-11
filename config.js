// Supabase connection. Both values are PUBLIC by design (the publishable/anon key only works through the
// row-level-security rules in supabase/schema.sql). Leave them empty to run in local demo mode.
window.ISLA_CONFIG = {
  supabaseUrl: 'https://yvgsabuohvronpxjimxz.supabase.co',
  supabaseAnonKey: 'sb_publishable_MRAB6X90AN5iWYzxxlKidQ_8Tb9mWi7',
  // Public half of the Web Push (VAPID) key pair for feed reminders. The private half lives only in Supabase Vault.
  vapidPublicKey: 'BNMqgHvDCYoWrN4PqxzkxGUFbGfs-PibeujSolD4BTJGqya5a3UP9cnb1GLtuJ-nZ62MJ89GP_MlUnW5j1e3Rak',
};
