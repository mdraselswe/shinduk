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
          "আপনি চাইলে টেলিগ্রামের অন্য কোনো চ্যাট থেকে ফাইল লাইব্রেরিতে কপি করতে পারেন। সেটা হয় শুধু আপনার বেছে নেওয়া চ্যাটে, আর সেই চ্যাটে কিছু বদলায় না।",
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
          "ফাইলের তালিকা আর থাম্বনেইল এই ডিভাইসে থেকে যায়, যদি না সাইন আউটের সময় সেগুলোও মুছতে বলেন।",
        ],
      },
      {
        title: "ভল্ট",
        points: [
          "ভল্টের ফাইল আপলোডের আগেই আপনার ব্রাউজারে AES-256 দিয়ে এনক্রিপ্ট হয়। টেলিগ্রাম শুধু অর্থহীন ডেটা পায়।",
          "চাবি আসে আপনার পাসওয়ার্ড থেকে (PBKDF2, ৬ লাখ রাউন্ড)। পাসওয়ার্ড আর রিকভারি কি দুটোই হারালে কেউ ফাইল খুলতে পারবে না, আমরাও না।",
          "ভল্টের ফাইলের নাম এনক্রিপ্ট করা থাকে। ফাইলের মাপ, ধরন আর তারিখ আপনার লাইব্রেরি গ্রুপের তালিকায় দেখা যায়।",
        ],
      },
      {
        title: "ছবিতে মানুষ চেনা",
        points: [
          "মুখ খোঁজা আর মেলানো হয় আপনার নিজের ডিভাইসে। কোনো ছবি বা মুখের তথ্য এ জন্য কোথাও পাঠানো হয় না।",
          "আপনি যে নাম দেন সেটা লাইব্রেরির তালিকার সঙ্গে আপনার নিজের গ্রুপে সেভ হয়, যাতে আপনার অন্য ডিভাইসেও দেখা যায়। সেটিংস থেকে পুরোটা বন্ধ করতে আর মুছতে পারেন।",
        ],
      },
      {
        title: "স্ক্যান আর লেখা পড়া",
        points: [
          "অ্যান্ড্রয়েড অ্যাপে কাগজ স্ক্যান হয় গুগলের স্ক্যানার (ML Kit) দিয়ে। পাতার সব কাজ আপনার ফোনেই হয়, পাতাগুলো ফোনেই থাকে।",
          "ওই স্ক্যানার থেকে গুগল কিছু কারিগরি তথ্য পায়: ফোনের মডেল, অ্যাপের নাম ও ভার্সন, এই ইনস্টলের একটা আইডি, স্ক্যানার কেমন চলল আর তার এরর। স্ক্যানার ব্যবহার না করলে কিছুই যায় না।",
          "স্ক্যান ও ছবির লেখা পড়া হয় আপনার নিজের ডিভাইসে, শুধু আপনি চাইলে। লেখাটা ফাইলের তালিকার সঙ্গে আপনার নিজের গ্রুপে সেভ হয়, যাতে অন্য ডিভাইসেও খোঁজা যায়। ভল্টের ফাইলের লেখা পড়া বা রাখা হয় না।",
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
        title: "গেস্ট ফোল্ডার",
        points: [
          "গেস্ট ফোল্ডার বানালে আপনার টেলিগ্রামে আলাদা একটা প্রাইভেট গ্রুপ হয়, যেখানে শিন্দুকের বট অ্যাডমিন থাকে। বট আপনার লাইব্রেরি গ্রুপে থাকে না।",
          "গেস্টের ফাইল, ফাইলের নাম আর ফোল্ডার তার ব্রাউজারেই এনক্রিপ্ট হয়। খুলতে পারেন শুধু সেই গেস্ট, আপনি, আর যাদের আপনি দেখার লিংক দেন।",
          "রিলে রাখে এনক্রিপ্ট করা তালিকা আর ছোট ছবি, ফাইলের মাপ আর সময়। কী আছে বা কী নাম, তা রিলে জানে না।",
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
          "কোনো বিজ্ঞাপন, আমাদের কোনো অ্যানালিটিক্স বা থার্ড-পার্টি স্ক্রিপ্ট নেই।",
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
          "If you want, you can copy files from another Telegram chat into your library. That happens only in chats you choose, and nothing in the chat changes.",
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
          "The list of your files and their thumbnails stay on this device, unless you choose to erase them too when you sign out.",
        ],
      },
      {
        title: "The vault",
        points: [
          "Vault files are encrypted in your browser with AES-256 before upload. Telegram only receives noise.",
          "The key comes from your password (PBKDF2, 600,000 rounds). If you lose both the password and the recovery key, nobody, not even us, can open the files.",
          "The names of vault files are encrypted. Their size, type and date can be seen in the file list in your library group.",
        ],
      },
      {
        title: "People in photos",
        points: [
          "Faces are found and matched on your own device. No photo or face data is sent anywhere for it.",
          "The names you give are saved with the file list in your own group, so your other devices show them too. You can turn all of it off and delete it in Settings.",
        ],
      },
      {
        title: "Scanning and reading text",
        points: [
          "In the Android app, papers are scanned with Google's scanner (ML Kit). The pages are worked on and stay on your phone.",
          "Google receives technical data from that scanner: the phone's model, the app's name and version, an id for this installation, how well it ran and its errors. This happens only if you use the scanner.",
          "Text in scans and pictures is read on your own device, only when you ask for it. It is saved with the file list in your own group, so search finds it on your other devices. Nothing is read or kept for vault files.",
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
        title: "Guest folders",
        points: [
          "A guest folder makes a separate private group in your Telegram, with Shinduk's bot as an admin. The bot is never in your library group.",
          "A guest's files, their names and folders are encrypted in the guest's browser. Only that guest, you, and the people you give a view link can open them.",
          "The relay keeps the encrypted list and small previews, file sizes and times. It doesn't know what is in them or what they are called.",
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
          "No ads, no analytics of our own, no third-party scripts.",
          "Nothing is ever deleted from your PC or phone on its own. Freeing up space always asks first.",
          "Shinduk is not an official Telegram app and is not affiliated with Telegram. It uses Telegram's public API.",
        ],
      },
    ],
  },
};
