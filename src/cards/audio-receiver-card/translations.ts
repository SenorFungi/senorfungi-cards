// UI texts of the audio receiver card. Add a language by adding a key.
const en = {
  playing: "Playing",
  ready: "Ready",
  off: "Off",
  shutting_down: "Shutting down …",
  not_connected: "Not connected",
  connected: "Connected",
  status_ok: "No problems",
  volume: "Volume",
  signal: "Wi-Fi signal",
  turn_on: "Turn on",
  turn_off: "Turn off",
  power_unavailable: "Power switch unavailable",
  confirm_off: "Turn off the power?",
  not_found: "Entity not found:",
  // Editor labels
  cfg_name: "Name (optional)",
  cfg_online_entity: "Connected (binary sensor)",
  cfg_playing_entity: "Playing (binary sensor)",
  cfg_title_entity: "Title",
  cfg_artist_entity: "Artist",
  cfg_volume_entity: "Volume",
  cfg_signal_entity: "Wi-Fi signal",
  cfg_power_entity: "Power switch",
  cfg_shutdown_entity: "Shutdown button",
  cfg_confirm_power_off: "Ask before turning off",
  cfg_problem_entities: "Problems (red)",
  cfg_warning_entities: "Warnings (orange)",
};

export type TextKey = keyof typeof en;

const de: Record<TextKey, string> = {
  playing: "Spielt",
  ready: "Bereit",
  off: "Aus",
  shutting_down: "Fährt herunter …",
  not_connected: "Nicht verbunden",
  connected: "Verbunden",
  status_ok: "Keine Probleme",
  volume: "Lautstärke",
  signal: "WLAN-Signal",
  turn_on: "Einschalten",
  turn_off: "Ausschalten",
  power_unavailable: "Schalter nicht verfügbar",
  confirm_off: "Strom ausschalten?",
  not_found: "Entität nicht gefunden:",
  cfg_name: "Name (optional)",
  cfg_online_entity: "Verbunden (Binärsensor)",
  cfg_playing_entity: "Spielt (Binärsensor)",
  cfg_title_entity: "Titel",
  cfg_artist_entity: "Interpret",
  cfg_volume_entity: "Lautstärke",
  cfg_signal_entity: "WLAN-Signal",
  cfg_power_entity: "Schalter für den Strom",
  cfg_shutdown_entity: "Knopf zum Herunterfahren",
  cfg_confirm_power_off: "Vor dem Ausschalten fragen",
  cfg_problem_entities: "Probleme (rot)",
  cfg_warning_entities: "Warnungen (orange)",
};

const languages: Record<string, Record<TextKey, string>> = { en, de };

export function t(language: string | undefined, key: TextKey): string {
  return (languages[(language ?? "en").split("-")[0]] ?? en)[key];
}
