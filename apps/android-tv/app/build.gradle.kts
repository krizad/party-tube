plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val defaultWebUrl = (project.findProperty("PARTYTUBE_TV_URL") as String?)
    ?.trim()
    ?.trimEnd('/')
    ?: ""

android {
    namespace = "cloud.krida.partytube.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "cloud.krida.partytube.tv"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "DEFAULT_WEB_URL", "\"$defaultWebUrl\"")
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
