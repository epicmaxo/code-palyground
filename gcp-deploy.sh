#!/bin/bash

# GCP Deployment Script for AI Coding Playground
# This script provisions an Ubuntu Linux VM on Google Cloud Engine, 
# installs Docker via a startup script, and prepares the environment.

PROJECT_ID="your-gcp-project-id" # Replace with your GCP Project ID
ZONE="us-central1-a"
VM_NAME="playground-vm"
MACHINE_TYPE="e2-medium"
# Replace with your actual Gemini API Key before running
GEMINI_API_KEY="YOUR_API_KEY_HERE"

echo "Creating GCP Virtual Machine..."

# Define the startup script for the VM
cat <<EOF > gcp-startup.sh
#!/bin/bash
# Install Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sh get-docker.sh
EOF

# Create the VM instance
gcloud compute instances create $VM_NAME \
    --project=$PROJECT_ID \
    --zone=$ZONE \
    --machine-type=$MACHINE_TYPE \
    --image-family=ubuntu-2204-lts \
    --image-project=ubuntu-os-cloud \
    --tags=http-server,playground-ports \
    --metadata-from-file startup-script=gcp-startup.sh

echo "Configuring Firewall Rules (Ports 80, 3000, 4000)..."
gcloud compute firewall-rules create allow-playground-ports \
    --project=$PROJECT_ID \
    --allow tcp:80,tcp:3000,tcp:4000 \
    --target-tags=playground-ports \
    --description="Allow incoming traffic for AI Coding Playground" || echo "Firewall rule may already exist."

IP_ADDRESS=$(gcloud compute instances describe $VM_NAME --project=$PROJECT_ID --zone=$ZONE --format='get(networkInterfaces[0].accessConfigs[0].natIP)')

echo ""
echo "Deployment finished. VM provisioning and Docker installation may take a few minutes."
echo "VM Public IP: $IP_ADDRESS"
echo ""
echo "To deploy the codebase to the VM, run:"
echo "  gcloud compute scp --recurse ./* $VM_NAME:~/ --project=$PROJECT_ID --zone=$ZONE"
echo ""
echo "Then, SSH into the VM:"
echo "  gcloud compute ssh $VM_NAME --project=$PROJECT_ID --zone=$ZONE"
echo ""
echo "Inside the VM, run the following commands to start the platform:"
echo "  export GEMINI_API_KEY='your-key'"
echo "  sudo docker compose up -d --build"
