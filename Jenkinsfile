pipeline {
    agent any
    options {
        disableConcurrentBuilds()
        timeout(time: 20, unit: 'MINUTES')
    }
    environment {
        PC3 = '172.16.20.12'
        REGISTRY = '172.16.20.103:8082'
    }
    stages {
        stage('Verify source') {
            steps {
                sh 'node --check server.mjs && node --check public/app.js && bash -n deploy/pc3.sh'
            }
        }
        stage('Build, push to Nexus, deploy on PC3') {
            steps {
                withCredentials([
                    sshUserPrivateKey(credentialsId: 'pc3-ssh-deploy-key', keyFileVariable: 'SSH_KEY', usernameVariable: 'SSH_USER'),
                    usernamePassword(credentialsId: 'nexus-registry-credentials', usernameVariable: 'NEXUS_USER', passwordVariable: 'NEXUS_PASS')
                ]) {
                    sh '''
                        set +x
                        set -eu
                        remote="$SSH_USER@$PC3"
                        image="$REGISTRY/campus-signal:$BUILD_NUMBER-$(git rev-parse --short HEAD)"
                        connect() { ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -i "$SSH_KEY" "$remote" "$@"; }

                        # Use a dedicated Docker credential directory on PC3.
                        config=$(connect 'mktemp -d /tmp/campus-registry.XXXXXXXX')
                        trap 'connect "rm -rf -- $config"' EXIT
                        printf '%s' "$NEXUS_PASS" | connect "docker --config $config login $REGISTRY -u '$NEXUS_USER' --password-stdin"

                        bundle=$(mktemp)
                        trap 'rm -f "$bundle"; connect "rm -rf -- $config"' EXIT
                        tar -cf "$bundle" Dockerfile server.mjs public
                        connect "docker build -t $image -" < "$bundle"
                        connect "docker --config $config push $image"
                        connect "docker --config $config pull $image"
                        connect 'test -r /data/apps/campus-signal/runtime.env && cat > /data/apps/campus-signal/compose.next.yaml' < compose.yaml
                        connect "bash -s -- $image" < deploy/pc3.sh
                    '''
                }
            }
        }
    }
}
