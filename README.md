# Campus Signal

Campus damage reporting with a mobile camera workflow, optional GPS and an authenticated facilities dashboard. The live feed shows the campus area, exact location, submission timestamp, photo and repair status. Timestamps come from the server and display in each staff member’s browser timezone.

## Run on your machine

Use Node.js 24 or newer. No package install is required.

```sh
export ADMIN_INVITE_CODE="$(openssl rand -hex 24)"
printf 'Staff invite: %s\n' "$ADMIN_INVITE_CODE"
node server.mjs
```

Use the displayed local invite to try staff sign-up. Open http://127.0.0.1:8080 and choose **Staff console → Create a staff account**. The reporter workflow is public. The sign-up code is shared with authorized staff. Remove it or rotate it after onboarding. Existing accounts can still sign in.

## Deployment on the college data center

The supplied Jenkinsfile is designed for a dedicated Gitea repository and Jenkins job on PC1. It builds on PC3, publishes a versioned image to Nexus on PC2, and uses Docker Compose on PC3 to deploy and verify health. An unsuccessful update attempts to restore the previously healthy version.

1. Create the dedicated Gitea repository on PC2 and use it as the SCM for a Jenkins Pipeline job. Point the job at this repository’s Jenkinsfile. Configure the project’s push webhook if desired.
2. Provide Node.js 24+ on the Jenkins agent. Verify the `pc3-ssh-deploy-key` and `nexus-registry-credentials` credential IDs and pin PC3’s verified host key in the Jenkins agent’s SSH known_hosts file. PC3 needs Docker Compose with `up --wait` and access to Nexus and the Node base image.
3. Provision `/data/apps/campus-signal/runtime.env` on PC3 as a restricted file. Include `ADMIN_INVITE_CODE=<random 24+ character secret>` and `SECURE_COOKIES=1`. The pipeline creates the storage directory owned by container UID 1000. The container joins the existing `network_tunnel-net`.
4. Run the Jenkins job. In your Nginx Proxy Manager GUI, add the chosen HTTPS hostname with forward host `campus-signal` and forward port `8080`. Allow at least a 10 MB request body. Keep the existing edge stack under its current management. HTTPS enables secure sign-in cookies and mobile geolocation.
5. Check `/health` through the assigned hostname. Create a staff account, submit a sample report from a second device, and verify the authenticated feed receives it with the expected location, timestamp and photo. Redeploy and confirm the same report remains available.

## Data layout

Reports, image bytes, staff accounts and sessions persist in one SQLite database at `/data/apps/campus-signal/storage/campus.sqlite` on PC3. An image and its report are committed in the same database transaction. PC4’s existing PostgreSQL remains available for other workloads. Campus Signal currently runs as one application instance with one physical data copy. For backups use SQLite’s online backup command or stop the app before copying its storage directory. Retain backups on separate data-center storage.

## Android APK

Install `releases/Campus-Signal-debug.apk` on Android 8.0 or newer. Open the file on the phone and follow Android’s installation prompt. This APK is signed for development and sideloading.

The app opens with a local preview of the reporter screen. Tap **Connect campus server** and enter the HTTPS origin assigned to the deployed Campus Signal service. The Android app then loads the live reporter and staff screens. Camera capture, the system image picker and optional approximate location are available. Reports and staff sign-in require a reachable server.

To rebuild, open the `android` directory in Android Studio, or run `./gradlew :app:assembleDebug` from that directory with Android SDK 36 and JDK 17 or newer installed. The generated APK is in `android/app/build/outputs/apk/debug/`. Android requires the same signing key for in-place updates.
