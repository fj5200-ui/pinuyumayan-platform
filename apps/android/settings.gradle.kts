pluginManagement {
 repositories {
  System.getenv("PDS_RD_MAVEN")?.let { maven { url = uri(it) } }
  google(); mavenCentral(); gradlePluginPortal()
 }
 resolutionStrategy { eachPlugin {
  if (requested.id.id in setOf("com.android.library", "com.android.application"))
   useModule("com.android.tools.build:gradle:" + requested.version)
 } }
}
dependencyResolutionManagement {
 repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
 repositories {
  System.getenv("PDS_RD_MAVEN")?.let { maven { url = uri(it) } }
  google(); mavenCentral()
 }
}
rootProject.name = "PinuyumayanPlatform"
include(":app", ":language-core", ":pds-native", ":media-core")
