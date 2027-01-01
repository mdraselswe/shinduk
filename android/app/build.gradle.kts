plugins {
    id("com.android.application")
}

// Debug builds may open another address (tests); a release always opens the live site.
val liveSite = "https://shinduk.shojashapta.com"
val testSite = providers.gradleProperty("site").getOrElse(liveSite)

// The signing key lives outside the repository; without it the release build is unsigned.
val keystore = providers.environmentVariable("ANDROID_KEYSTORE").orNull

android {
    namespace = "com.shojashapta.shinduk"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.shojashapta.shinduk"
        minSdk = 29
        targetSdk = 36
        // Raise both with every release; `site.apps.androidVersion` in the web app announces it.
        versionCode = 6
        versionName = "0.6.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "SITE", "\"$liveSite\"")
        manifestPlaceholders["cleartext"] = "false"
    }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").get()
                keyAlias = "shinduk"
                keyPassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").get()
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("String", "SITE", "\"$testSite\"")
            manifestPlaceholders["cleartext"] = "true"
            // On GitHub the tried build is shrunk like the real one, so what shrinking breaks shows there.
            if (providers.gradleProperty("shrinkDebug").isPresent) {
                isMinifyEnabled = true
                proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            }
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    lint {
        warningsAsErrors = false
        abortOnError = true
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.exifinterface:exifinterface:1.4.2")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    // The document scanner's window lives in Google Play services; this only opens it.
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")

    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test:core-ktx:1.7.0")
    androidTestImplementation("androidx.test.ext:junit-ktx:1.3.0")
    androidTestImplementation("androidx.test.uiautomator:uiautomator:2.4.1")
    androidTestImplementation("androidx.work:work-testing:2.12.0")
}
