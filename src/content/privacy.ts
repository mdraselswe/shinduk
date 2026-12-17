/** Privacy page content, one entry per language. */
export interface PrivacyContent {
  sections: readonly { title: string; points: readonly string[] }[];
}

export const privacyContent: Record<string, PrivacyContent> = {
  bn: {
    sections: [
      {
        title: "আপনার ফাইল কোথায় থাকে",
        points: [
          "প্রতিটি ফাইল যায় আপনার নিজের টেলিগ্রাম অ্যাকাউন্টের “Shinduk Library” নামের প্রাইভেট গ্রুপে। গ্রুপটি শুধু আপনি দেখতে পান।",
          "শিন্দুকের এমন কোনো সার্ভার নেই যেখানে আপনার ফাইল, ছবি বা ফোল্ডারের তালিকা জমা থাকে।",
          "ফাইলের তালিকা (ইনডেক্স) এই ডিভাইসে থাকে, আর একটা কপি আপনার লাইব্রেরি গ্রুপে সেভ হয়, যাতে নতুন ডিভাইসে সব ফিরে পান।",
        ],
      },
      {
        title: "আপনার টেলিগ্রাম লগইন",
        points: [
          "সাইন ইন হয় সরাসরি আপনার ব্রাউজার থেকে টেলিগ্রামের সার্ভারে, টেলিগ্রাম ওয়েবের মতোই।",
          "লগইন সেশন থাকে শুধু এই ব্রাউজারের স্টোরেজে। আমরা কখনো সেটা দেখি না, পাই না, রাখি না।",
          "সাইন আউট করলে এই ব্রাউজার সেশন মুছে দেয়। টেলিগ্রামের Settings → Devices থেকেও যেকোনো সময় বন্ধ করতে পারেন।",
        ],
      },
      {
        title: "ভল্ট",
        points: [
          "ভল্টের ফাইল আপলোডের আগেই আপনার ব্রাউজারে AES-256 দিয়ে এনক্রিপ্ট হয়। টেলিগ্রাম শুধু অর্থহীন ডেটা পায়।",
          "চাবি আসে আপনার পাসওয়ার্ড থেকে (PBKDF2, ৬ লাখ রাউন্ড)। পাসওয়ার্ড আর রিকভারি কি দুটোই হারালে কেউ — আমরাও না — ফাইল খুলতে পারবে না।",
        ],
      },
      {
        title: "শেয়ার লিংক",
        points: [
          "লিংক বানালে ফাইলটি আপনার ব্রাউজারে নতুন একটা চাবি দিয়ে এনক্রিপ্ট হয়। চাবি থাকে লিংকের # এর পরের অংশে, যা কোনো সার্ভারে যায় না।",
          "এনক্রিপ্ট করা টুকরোগুলো শিন্দুকের বট আর একটা ছোট রিলে সার্ভারের মাধ্যমে যায়। রিলে শুধু এনক্রিপ্ট করা ডেটা দেখে, আর মেয়াদ শেষে নিজে থেকেই ভুলে যায়।",
        ],
      },
      {
        title: "বেটা ইনভাইট",
        points: [
          "ইনভাইট কোড দিলে রিলে রাখে আপনার টেলিগ্রাম আইডি, নাম আর @ইউজারনেম, আর অ্যাপ খুললে সেটা হালনাগাদ করে।",
          "এটা শুধু শিন্দুকের ওনার দেখতে পান, যাতে জানেন কে কোন কোড দিয়ে ঢুকেছে। আপনার ফাইল, ফোন নম্বর বা চ্যাট এর মধ্যে থাকে না।",
        ],
      },
      {
        title: "যা আমরা করি না",
        points: [
          "কোনো বিজ্ঞাপন, অ্যানালিটিক্স বা থার্ড-পার্টি স্ক্রিপ্ট নেই।",
          "আপনার পিসি বা ফোন থেকে নিজে থেকে কিছু মুছি না। জায়গা খালি করার আগে সবসময় জিজ্ঞেস করি।",
          "শিন্দুক টেলিগ্রামের অফিশিয়াল অ্যাপ নয়, এবং টেলিগ্রামের সাথে যুক্তও নয়। এটা টেলিগ্রামের পাবলিক API ব্যবহার করে।",
        ],
      },
    ],
  },
  en: {
    sections: [
      {
        title: "Where your files live",
        points: [
          "Every file goes to a private group called “Shinduk Library” in your own Telegram account. Only you can see it.",
          "Shinduk has no server that stores your files, photos or folder lists.",
          "The list of your files (the index) lives on this device, and a copy is saved in your library group so a new device can restore everything.",
        ],
      },
      {
        title: "Your Telegram login",
        points: [
          "Signing in goes straight from your browser to Telegram's servers, just like Telegram Web.",
          "The login session is kept only in this browser's storage. We never see it, receive it or store it.",
          "Signing out deletes the session from this browser. You can also end it any time in Telegram under Settings → Devices.",
        ],
      },
      {
        title: "The vault",
        points: [
          "Vault files are encrypted in your browser with AES-256 before upload. Telegram only receives noise.",
          "The key comes from your password (PBKDF2, 600,000 rounds). If you lose both the password and the recovery key, nobody, not even us, can open the files.",
        ],
      },
      {
        title: "Share links",
        points: [
          "When you make a link, the file is encrypted in your browser with a new key. The key is in the part of the link after #, which browsers never send to any server.",
          "The encrypted pieces travel through Shinduk's bot and a small relay. The relay only ever sees encrypted data and forgets it when the link expires.",
        ],
      },
      {
        title: "Beta invites",
        points: [
          "When you enter an invite code, the relay keeps your Telegram id, name and @username, and updates them when you open the app.",
          "Only Shinduk's owner sees them, to know who joined with which code. Your files, phone number and chats are never part of it.",
        ],
      },
      {
        title: "What we don't do",
        points: [
          "No ads, no analytics, no third-party scripts.",
          "Nothing is ever deleted from your PC or phone on its own. Freeing up space always asks first.",
          "Shinduk is not an official Telegram app and is not affiliated with Telegram. It uses Telegram's public API.",
        ],
      },
    ],
  },
};
