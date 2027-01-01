plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "no.reelsbrowser.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "no.reelsbrowser.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 10
        versionName = "0.1.9"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}
