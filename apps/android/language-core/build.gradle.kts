plugins {
 id("com.android.library")
 id("org.jetbrains.kotlin.android")
 id("org.jetbrains.kotlin.plugin.compose")
}
android {
 namespace = "tw.pinuyumayan.language"
 compileSdk = providers.gradleProperty("pdsCompileSdk").get().toInt()
 defaultConfig { minSdk = providers.gradleProperty("pdsMinSdk").get().toInt() }
 buildToolsVersion = "36.0.0"
 compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
 buildFeatures { compose = true }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
 implementation(project(":pds-native"))
 implementation("androidx.activity:activity-compose:1.12.4")
 implementation("com.google.code.gson:gson:2.11.0")
 testImplementation("junit:junit:4.13.2")
}
