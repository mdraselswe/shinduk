# ML Kit finds its parts by name and makes them with their empty constructor, which its own rules
# don't mention: without this the document scanner fails with a NullPointerException.
-keep class * implements com.google.firebase.components.ComponentRegistrar { void <init>(); }
