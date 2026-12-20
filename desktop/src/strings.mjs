export const STRINGS = {
  en: {
    open: "Open Shinduk",
    autostart: "Start when this computer starts",
    update: "Restart to update to {version}",
    getUpdate: "Get version {version}",
    quit: "Quit (stops backing up)",
    stillOn: "Shinduk is still backing up",
    stillOnBody: "It stays here in the tray. To stop it, right-click the icon and choose Quit.",
    offline: "Waiting for the internet…",
    noFolder: "This folder can't be backed up",
    noFolderBody:
      "It belongs to the system or holds keys and passwords. Choose a folder inside it, or another one.",
    write: "Let Shinduk delete files in “{folder}”?",
    writeBody: "Only the backed-up files you chose in Free up space are deleted.",
    restore: "Let Shinduk put files into “{folder}”?",
    restoreBody: "Only the files you are restoring are written. Nothing there is overwritten.",
    allow: "Allow",
    cancel: "Cancel",
  },
  bn: {
    open: "শিন্দুক খুলুন",
    autostart: "কম্পিউটার চালু হলে শুরু হবে",
    update: "{version} আপডেট নিতে আবার চালু করুন",
    getUpdate: "{version} সংস্করণ নামান",
    quit: "বন্ধ করুন (ব্যাকআপ থামবে)",
    stillOn: "শিন্দুক ব্যাকআপ চালিয়ে যাচ্ছে",
    stillOnBody: "এটি ট্রেতে আছে। থামাতে আইকনে রাইট-ক্লিক করে বন্ধ করুন বেছে নিন।",
    offline: "ইন্টারনেটের অপেক্ষায়…",
    noFolder: "এই ফোল্ডার ব্যাকআপ করা যাবে না",
    noFolderBody:
      "এটি সিস্টেমের ফোল্ডার, বা এতে পাসওয়ার্ড ও চাবি থাকে। ভেতরের কোনো ফোল্ডার বা অন্য ফোল্ডার বেছে নিন।",
    write: "শিন্দুককে “{folder}” ফোল্ডারের ফাইল মুছতে দেবেন?",
    writeBody: "জায়গা খালি করার সময় আপনি যেসব ব্যাকআপ হওয়া ফাইল বেছেছেন, শুধু সেগুলোই মোছা হবে।",
    restore: "শিন্দুককে “{folder}” ফোল্ডারে ফাইল রাখতে দেবেন?",
    restoreBody: "আপনি যেসব ফাইল ফিরিয়ে আনছেন, শুধু সেগুলোই রাখা হবে। সেখানকার কোনো ফাইল বদলাবে না।",
    allow: "অনুমতি দিন",
    cancel: "বাতিল",
  },
};

export function text(lang, key, values = {}) {
  const found = STRINGS[lang]?.[key] ?? STRINGS.en[key];
  return found.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
}
