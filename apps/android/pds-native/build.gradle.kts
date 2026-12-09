plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}
// 主專案控制 AGP/Kotlin/SDK/BOM 版本；不另外鎖定或覆蓋。
android {
    namespace = "tw.pinuyumayan.pds"
    compileSdk = providers.gradleProperty("pdsCompileSdk").get().toInt()
    defaultConfig {
        minSdk = providers.gradleProperty("pdsMinSdk").get().toInt()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    buildToolsVersion = "36.0.0"
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
    val bom = providers.gradleProperty("pdsComposeBom").get()
    api(platform("androidx.compose:compose-bom:$bom"))
    api("androidx.compose.ui:ui")
    api("androidx.compose.ui:ui-tooling-preview")
    api("androidx.compose.foundation:foundation")
    api("androidx.compose.material3:material3")
    debugImplementation("androidx.compose.ui:ui-tooling")
    // Enable device-test dependencies only for instrumentation builds.
    if (providers.gradleProperty("pdsInstrumentation").orNull == "true") {
    androidTestImplementation(platform("androidx.compose:compose-bom:$bom"))
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    }
    constraints {
        api("androidx.activity:activity:1.12.4")
        api("androidx.activity:activity-compose:1.12.4")
        api("androidx.activity:activity-ktx:1.12.4")
        api("androidx.annotation:annotation:1.9.1")
        api("androidx.annotation:annotation-experimental:1.4.1")
        api("androidx.annotation:annotation-jvm:1.9.1")
        api("androidx.arch.core:core-common:2.2.0")
        api("androidx.arch.core:core-runtime:2.2.0")
        api("androidx.collection:collection:1.5.0")
        api("androidx.collection:collection-jvm:1.5.0")
        api("androidx.collection:collection-ktx:1.5.0")
        api("androidx.core:core:1.16.0")
        api("androidx.core:core-ktx:1.16.0")
        api("androidx.core:core-viewtree:1.0.0")
        api("androidx.lifecycle:lifecycle-common:2.10.0")
        api("androidx.lifecycle:lifecycle-common-java8:2.10.0")
        api("androidx.lifecycle:lifecycle-common-jvm:2.10.0")
        api("androidx.lifecycle:lifecycle-livedata:2.10.0")
        api("androidx.lifecycle:lifecycle-livedata-core:2.10.0")
        api("androidx.lifecycle:lifecycle-livedata-core-ktx:2.10.0")
        api("androidx.lifecycle:lifecycle-process:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime-android:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime-compose-android:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime-ktx:2.10.0")
        api("androidx.lifecycle:lifecycle-runtime-ktx-android:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-android:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-compose-android:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-ktx:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-savedstate:2.10.0")
        api("androidx.lifecycle:lifecycle-viewmodel-savedstate-android:2.10.0")
        api("androidx.savedstate:savedstate:1.4.0")
        api("androidx.savedstate:savedstate-android:1.4.0")
        api("androidx.savedstate:savedstate-compose:1.4.0")
        api("androidx.savedstate:savedstate-compose-android:1.4.0")
        api("androidx.savedstate:savedstate-ktx:1.4.0")
        api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
        api("org.jetbrains.kotlinx:kotlinx-coroutines-bom:1.10.2")
        api("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
        api("org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm:1.10.2")
        api("org.jetbrains.kotlinx:kotlinx-serialization-bom:1.7.3")
        api("org.jetbrains.kotlinx:kotlinx-serialization-core:1.7.3")
        api("org.jetbrains.kotlinx:kotlinx-serialization-core-jvm:1.7.3")
    }
    testImplementation("junit:junit:4.13.2")
}
