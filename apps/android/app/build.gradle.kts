plugins {
 id("com.android.application")
 id("org.jetbrains.kotlin.android")
 id("org.jetbrains.kotlin.plugin.compose")
}
android {
 namespace = "tw.pinuyumayan.app"
 compileSdk = 36
 buildToolsVersion = "36.0.0"
 defaultConfig {
  applicationId = "tw.pinuyumayan.platform"
  minSdk = 29
  targetSdk = 36
  versionCode = 2026120901
  versionName = "2026.12.09"
 }
 buildTypes {
  debug { applicationIdSuffix = ".debug"; versionNameSuffix = "-debug" }
  release { isMinifyEnabled = false }
 }
 compileOptions {
  sourceCompatibility = JavaVersion.VERSION_17
  targetCompatibility = JavaVersion.VERSION_17
 }
 buildFeatures { compose = true }
 packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
 implementation(project(":pds-native"))
 implementation(project(":language-core"))
 implementation(project(":media-core"))
 implementation("androidx.activity:activity-compose:1.12.4")
 implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
 implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
 implementation("com.google.code.gson:gson:2.11.0")
 testImplementation("junit:junit:4.13.2")
}
