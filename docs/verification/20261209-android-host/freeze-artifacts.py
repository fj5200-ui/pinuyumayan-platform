from pathlib import Path
import subprocess,hashlib,json,zipfile,xml.etree.ElementTree as ET,shutil,sys
repo=Path('/srv/pinuyumayan/worktrees/main-takeover-android-host')
stage=Path('/srv/pinuyumayan-validation/takeover-android-host-20261209')
source=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()
assert (stage/'build-final-finished.txt').exists()
inputs=json.loads((stage/'final-build-inputs.json').read_text())
assert inputs['sourceCommit']==source
for name,digest in inputs['files'].items():
 assert hashlib.sha256((repo/name).read_bytes()).hexdigest()==digest,name
unit=repo/'apps/android/app/build/test-results/testDebugUnitTest/TEST-tw.pinuyumayan.app.HostPolicyTest.xml'
suite=ET.parse(unit).getroot()
assert (suite.attrib['tests'],suite.attrib['failures'],suite.attrib['errors'])==('7','0','0')
shutil.copyfile(unit,stage/'unit-final.xml')
build=repo/'apps/android/app/build/outputs/apk'
debug=build/'debug/app-debug.apk'
release=build/'release/app-release-unsigned.apk'
markers=[b'Ltw/pinuyumayan/app/HostProofRunner;',b'Ltw/pinuyumayan/app/HostProofApplication;',b'FIXTURE_UNAVAILABLE']
for path,wanted in [(debug,True),(release,False)]:
 with zipfile.ZipFile(path) as z:
  dex=b''.join(z.read(n) for n in z.namelist() if n.endswith('.dex'))
 for marker in markers: assert (marker in dex)==wanted,(path,marker)
manifest=repo/'apps/android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml'
root=ET.parse(manifest).getroot()
assert root.find('instrumentation') is None
app=root.find('application')
ns='{http://schemas.android.com/apk/res/android}'
assert app.attrib[ns+'allowBackup']=='false'
assert app.attrib[ns+'usesCleartextTraffic']=='false'
shutil.copyfile(manifest,stage/'release-merged-manifest.xml')
artifacts=[]
for variant,path in [('debug',debug),('release-unsigned',release)]:
 dest=stage/'artifacts'/('pinuyumayan-host-'+source[:7]+'-'+variant+'.apk')
 assert not dest.exists(),dest
 shutil.copyfile(path,dest)
 artifacts.append({'variant':variant,'path':str(dest),'sha256':hashlib.sha256(dest.read_bytes()).hexdigest(),'bytes':dest.stat().st_size})
record={'sourceCommit':source,'buildJob':sys.argv[1],'buildExitCode':0,'inputFiles':len(inputs['files']),'inputFilesUnchanged':True,'hostUnitTests':{'passed':7,'total':7},'releaseFixtureClassesAbsent':True,'debugFixtureClassesPresent':True,'releaseInstrumentationAbsent':True,'releaseCleartextForbidden':True,'releaseBackupDisabled':True,'artifacts':artifacts,'releaseSigned':False,'deployed':False}
(stage/'artifact-manifest.json').write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(record,ensure_ascii=False,indent=2))
