plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val parallelInstall = providers.gradleProperty("parallelInstall").orNull == "true"

android {
    namespace = "no.reelsbrowser.app"
    compileSdk = 35

    defaultConfig {
        applicationId = if (parallelInstall) "no.reelsbrowser.app.preview" else "no.reelsbrowser.app"
        manifestPlaceholders["appLabel"] = if (parallelInstall) "@string/preview_app_name" else "@string/app_name"
        minSdk = 26
        targetSdk = 34
        versionCode = 4
        versionName = "0.1.3"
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
