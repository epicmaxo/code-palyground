#!/bin/bash

# Azure Deployment Script for AI Coding Playground
# This script provisions an Ubuntu Linux VM, installs Docker, and deploys the docker-compose stack.

RESOURCE_GROUP="AICodingPlaygroundRG"
LOCATION="eastus"
VM_NAME="PlaygroundVM"
ADMIN_USER="azureuser"
# Replace with your actual Gemini API Key before running
GEMINI_API_KEY="YOUR_API_KEY_HERE"

echo "Creating Resource Group..."
az group create --name $RESOURCE_GROUP --location $LOCATION

echo "Creating Virtual Machine..."
az vm create \
  --resource-group $RESOURCE_GROUP \
  --name $VM_NAME \
  --image Ubuntu2204 \
  --admin-username $ADMIN_USER \
  --generate-ssh-keys \
  --size Standard_B2s \
  --public-ip-sku Standard

echo "Opening Ports (80 for Frontend, 3000 for Direct Frontend, 4000 for Backend)..."
az vm open-port --resource-group $RESOURCE_GROUP --name $VM_NAME --port 80 --priority 1001
az vm open-port --resource-group $RESOURCE_GROUP --name $VM_NAME --port 3000 --priority 1002
az vm open-port --resource-group $RESOURCE_GROUP --name $VM_NAME --port 4000 --priority 1003

IP_ADDRESS=$(az vm show -d -g $RESOURCE_GROUP -n $VM_NAME --query publicIps -o tsv)
echo "VM Public IP: $IP_ADDRESS"

echo "Deploying via Custom Script Extension..."
# The cloud-init script will install Docker, clone your repository, and start the stack.
cat <<EOF > cloud-init.sh
#!/bin/bash
curl -fsSL https://get.docker.com -o get-docker.sh
sh get-docker.sh
usermod -aG docker $ADMIN_USER

# Clone the repository (Assuming you push this code to a public GitHub repo)
# git clone https://github.com/your-username/ai-coding-playground.git /home/$ADMIN_USER/ai-coding-playground
# cd /home/$ADMIN_USER/ai-coding-playground

# For manual deployment, copy files via scp, then run:
# export GEMINI_API_KEY="$GEMINI_API_KEY"
# docker compose up -d --build
EOF

az vm extension set \
  --resource-group $RESOURCE_GROUP \
  --vm-name $VM_NAME \
  --name customScript \
  --publisher Microsoft.Azure.Extensions \
  --settings '{"script": "'$(base64 -w 0 cloud-init.sh)'"}'

echo "Deployment finished."
echo "To manually deploy files to the VM:"
echo "scp -r ./* $ADMIN_USER@$IP_ADDRESS:/home/$ADMIN_USER/"
echo "ssh $ADMIN_USER@$IP_ADDRESS"
echo "Inside the VM run: export GEMINI_API_KEY='your-key' && docker compose up -d --build"
