#!/usr/bin/env python3
import urllib.request
import json
import os
import time
import sys

# Create images directory
os.makedirs('images', exist_ok=True)

image_urls = set()

jsonl_file = 'dataset.jsonl'
# Handle custom filename if provided as argument
if len(sys.argv) > 1:
    jsonl_file = sys.argv[1]

if not os.path.exists(jsonl_file):
    print(f"Error: {jsonl_file} not found in the current directory.")
    print("Please export your dataset from the extension, place the .jsonl file here, and rename it to 'dataset.jsonl' (or pass the filename as an argument).")
    sys.exit(1)

# Parse JSONL to find image URLs
print(f"Scanning {jsonl_file} for images...")
try:
    with open(jsonl_file, 'r', encoding='utf-8') as f:
        for line in f:
            if not line.strip(): continue
            data = json.loads(line)
            for msg in data.get('messages', []):
                if msg.get('role') == 'user':
                    for content in msg.get('content', []):
                        if content.get('type') == 'image':
                            image_urls.add(content['image'])
except json.JSONDecodeError as e:
    print(f"Error parsing JSONL file: {e}")
    sys.exit(1)

if not image_urls:
    print("No images found in the dataset.")
    sys.exit(0)

print(f"Found {len(image_urls)} unique images. Starting download...")

# Download images
success_count = 0
for i, url in enumerate(image_urls):
    filename = f"images/img_{i}.jpg"
    try:
        print(f"Downloading [{i+1}/{len(image_urls)}]: {url}")
        # Setting a user-agent to avoid basic blocks
        req = urllib.request.Request(
            url, 
            headers={'User-Agent': 'Mozilla/5.0'}
        )
        with urllib.request.urlopen(req) as response, open(filename, 'wb') as out_file:
            data = response.read()
            out_file.write(data)
        success_count += 1
        time.sleep(0.5) # Be gentle with OFPRA servers
    except Exception as e:
        print(f"Error downloading {url}: {e}")

print(f"\nDownload complete. Successfully downloaded {success_count}/{len(image_urls)} images.")
print("You can now replace the remote URLs in your JSONL with the local paths (e.g., 'images/img_0.jpg') for MLX training.")
