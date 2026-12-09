plugins {
 id("com.android.library")
 id("org.jetbrains.kotlin.android")
}
android {
 namespace = "tw.pinuyumayan.media"
 compileSdk = providers.gradleProperty("pdsCompileSdk").get().toInt()
 defaultConfig { minSdk = providers.gradleProperty("pdsMinSdk").get().toInt() }
 buildToolsVersion = "36.0.0"
 compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies { testImplementation("junit:junit:4.13.2") }
