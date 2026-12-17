/**
 * Landing page content, one entry per language (missing ones fall back to the
 * default locale). Icons are mapped to lucide icons in the page.
 */
export type FeatureIcon = "folder" | "timeline" | "share" | "vault" | "copy" | "restore";

export interface HomeContent {
  hero: { eyebrow: string; title: string; body: string; primaryCta: string; secondaryCta: string };
  trust: readonly string[];
  featuresTitle: string;
  features: readonly { icon: FeatureIcon; title: string; body: string }[];
  howTitle: string;
  steps: readonly string[];
  faqTitle: string;
  faq: readonly { q: string; a: string }[];
  final: { title: string; body: string };
  disclaimer: string;
}

export const homeContent: Record<string, HomeContent> = {
  bn: {
    hero: {
      eyebrow: "প্রাইভেট বেটা · ফ্রি",
      title: "প্রতিটি ছবি আর ফাইল, নিরাপদে নিজের টেলিগ্রাম ক্লাউডে",
      body: "আপনার বেছে নেওয়া পিসি আর ফোনের ফোল্ডার শিন্দুক ব্যাকআপ রাখে, ফোল্ডার আর তারিখ ধরে সাজিয়ে রাখে, আর যেকোনো জায়গা থেকে খোলা, ডাউনলোড বা শেয়ার করতে দেয়। আসল কোয়ালিটি। স্টোরেজের কোনো বিল নেই।",
      primaryCta: "ব্যাকআপ শুরু করুন",
      secondaryCta: "কীভাবে প্রাইভেট থাকে",
    },
    trust: [
      "আপনার টেলিগ্রাম লগইন আপনার ব্রাউজারের বাইরে যায় না",
      "কোনো বিজ্ঞাপন নেই, কোনো ট্র্যাকার নেই",
      "আসল কোয়ালিটি, প্রতি ফাইল ২ জিবি পর্যন্ত (প্রিমিয়ামে ৪ জিবি), বড় ফাইল ভাগ করে",
    ],
    featuresTitle: "ব্যাকআপ যেমন হওয়া উচিত",
    features: [
      {
        icon: "folder",
        title: "ফোল্ডার ব্যাকআপ, সবসময় আপডেট",
        body: "পিসির ফোল্ডার একবার বেছে দিন। শিন্দুক মনে রাখে, নতুন আর বদলানো ফাইল আপলোড করে, আগে থাকা ফাইল বাদ দেয়।",
      },
      {
        icon: "timeline",
        title: "জীবনের একটা টাইমলাইন",
        body: "ছবি আর ভিডিও সাজানো থাকে তোলার দিন ধরে — কপির তারিখ না, ক্যামেরার নিজের তথ্য থেকে।",
      },
      {
        icon: "share",
        title: "খুলুন, স্ট্রিম করুন, শেয়ার করুন",
        body: "ছবি, পিডিএফ আর টেক্সট দেখুন। ডাউনলোড চলতে চলতেই ভিডিও চলে। যেকোনো অ্যাপে ফাইল পাঠান, অথবা মেয়াদসহ লিংক বানান।",
      },
      {
        icon: "vault",
        title: "তালাবদ্ধ ভল্ট",
        body: "প্রাইভেট ফাইল আপলোডের আগেই আপনার ব্রাউজারে এনক্রিপ্ট হয়। টেলিগ্রামও শুধু অর্থহীন ডেটা দেখে। পাসওয়ার্ড ভুলে গেলে রিকভারি কি দিয়ে ঢুকতে পারবেন।",
      },
      {
        icon: "copy",
        title: "কোনো ডুপ্লিকেট নেই",
        body: "প্রতিটি ফাইলের ফিঙ্গারপ্রিন্ট নেওয়া হয়। তিন ফোল্ডারে একই ছবি থাকলেও রাখা হয় একবার।",
      },
      {
        icon: "restore",
        title: "যেকোনো ডিভাইসে ফিরে পান",
        body: "নতুন ফোন বা পিসিতে সাইন ইন করলেই ফোল্ডার আর টাইমলাইন ফিরে আসে, আপনার নিজের টেলিগ্রাম থেকে।",
      },
    ],
    howTitle: "কীভাবে কাজ করে",
    steps: [
      "টেলিগ্রাম দিয়ে সাইন ইন করুন। শিন্দুক একটা প্রাইভেট গ্রুপ বানায় — Shinduk Library — যেটা শুধু আপনি দেখতে পান।",
      "পিসির ফোল্ডার, বা ফোনের ছবি আর ফাইল বেছে নিন।",
      "ফাইল আসল কোয়ালিটিতে আপলোড হয়, প্রতিটি ফোল্ডারের জন্য আলাদা টপিকে, পাথ আর তারিখসহ।",
      "যেকোনো ডিভাইস থেকে ফোল্ডার বা তারিখ ধরে দেখুন।",
    ],
    faqTitle: "প্রশ্ন",
    faq: [
      {
        q: "সত্যিই ফ্রি?",
        a: "হ্যাঁ। আপনার ফাইল থাকে আপনার টেলিগ্রাম অ্যাকাউন্টে, যার কোনো স্টোরেজ সীমা নেই। শিন্দুকের এমন কোনো সার্ভার নেই যেখানে আপনার ফাইল জমা থাকে।",
      },
      {
        q: "শিন্দুক কি আমার টেলিগ্রাম চ্যাট পড়তে পারে?",
        a: "শিন্দুক পুরোটাই আপনার ব্রাউজারে চলে। আপনার লগইন আপনার ডিভাইসেই থাকে, আমাদের কাছে কখনো আসে না। এটা শুধু নিজের লাইব্রেরি গ্রুপ নিয়ে কাজ করে।",
      },
      {
        q: "ব্যাকগ্রাউন্ডে কি সিঙ্ক চলতে থাকে?",
        a: "শিন্দুক খোলা থাকলে ফোল্ডারগুলোর দিকে নজর রাখে আর বদল আপলোড করে। বন্ধ থাকলে ব্রাউজার ওয়েব অ্যাপ থামিয়ে দেয়, তাই মাঝে মাঝে শিন্দুক খুললেই বাকিটা ধরে ফেলে।",
      },
      {
        q: "পিসি বা ফোন থেকে কি ফাইল মুছে দেবে?",
        a: "নিজে থেকে কখনো না। জায়গা খালি করতে চাইলে শিন্দুক দেখায় কোনগুলো নিরাপদে ব্যাকআপ হয়েছে, আর কিছু মোছার আগে জিজ্ঞেস করে।",
      },
      {
        q: "কে যোগ দিতে পারবে?",
        a: "শিন্দুক এখন প্রাইভেট বেটায় আছে। এখন যারা ব্যবহার করছেন, তাদের কারো কাছ থেকে ইনভাইট কোড লাগবে।",
      },
    ],
    final: { title: "আপনার স্মৃতির জন্য একটা নিরাপদ সিন্দুক", body: "দুই মিনিটে সেটআপ। পিসি আর ফোনে চলে।" },
    disclaimer: "শিন্দুক একটি স্বাধীন অ্যাপ, টেলিগ্রামের সাথে এর কোনো সম্পর্ক নেই।",
  },
  en: {
    hero: {
      eyebrow: "Private beta · free",
      title: "Every photo and file, kept safe in your own Telegram cloud",
      body: "Shinduk backs up the folders you choose from your PC and phone, keeps them organised by folder and by date, and lets you open, download or share anything, anywhere. Original quality. No storage bill.",
      primaryCta: "Start backing up",
      secondaryCta: "How it stays private",
    },
    trust: [
      "Your Telegram login never leaves your browser",
      "No ads, no trackers",
      "Original quality, up to 2 GB per file (4 GB with Premium), bigger files split",
    ],
    featuresTitle: "Everything a backup should be",
    features: [
      {
        icon: "folder",
        title: "Folder backup that keeps up",
        body: "Pick folders on your PC once. Shinduk remembers them, uploads new and changed files, and skips the ones it already has.",
      },
      {
        icon: "timeline",
        title: "A timeline of your life",
        body: "Photos and videos are sorted by the day they were taken, read from the camera's own data, not the copy date.",
      },
      {
        icon: "share",
        title: "Open, stream, share",
        body: "Preview photos, PDFs and text. Videos start playing while they download. Send files to any app, or make a link that expires.",
      },
      {
        icon: "vault",
        title: "A locked vault",
        body: "Private files are encrypted in your browser before upload. Even Telegram sees only noise. A recovery key gets you back in if you forget the password.",
      },
      {
        icon: "copy",
        title: "No duplicates",
        body: "Every file is fingerprinted. The same photo in three folders is stored once.",
      },
      {
        icon: "restore",
        title: "Restores anywhere",
        body: "Sign in on a new phone or PC and your folders and timeline come back, rebuilt from your own Telegram.",
      },
    ],
    howTitle: "How it works",
    steps: [
      "Sign in with Telegram. Shinduk creates a private group, Shinduk Library, that only you can see.",
      "Choose folders on your PC, or photos and files on your phone.",
      "Files upload in their original quality, one topic per folder, with their path and date.",
      "Browse by folder or by date, from any device.",
    ],
    faqTitle: "Questions",
    faq: [
      {
        q: "Is it really free?",
        a: "Yes. Your files live in your Telegram account, which has no storage limit. Shinduk has no servers that store your files.",
      },
      {
        q: "Can Shinduk read my Telegram chats?",
        a: "Shinduk runs entirely in your browser. Your login stays on your device and is never sent to us. It only works with its own library group.",
      },
      {
        q: "Does it keep syncing in the background?",
        a: "While Shinduk is open, it watches your folders and uploads changes. Browsers pause web apps when they are closed, so open Shinduk now and then and it catches up.",
      },
      {
        q: "Will it delete files from my PC or phone?",
        a: "Never on its own. If you want to free up space, Shinduk shows exactly what is safely backed up and asks before removing anything.",
      },
      {
        q: "Who can join?",
        a: "Shinduk is in a private beta. You need an invite code from someone already using it.",
      },
    ],
    final: {
      title: "Your memories deserve a safe chest",
      body: "Set up in two minutes. Works on PC and phone.",
    },
    disclaimer: "Shinduk is an independent app and is not affiliated with Telegram.",
  },
};
