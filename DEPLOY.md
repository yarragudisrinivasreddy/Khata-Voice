# Deploy to Cloud Run

Redeem the Google Cloud credit first, and set a budget alert on that billing account.

```bash
export PROJECT=your-project-id
export REGION=asia-south1
gcloud config set project $PROJECT
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com firestore.googleapis.com
# a named Native database, so an existing default database is left untouched
gcloud firestore databases create --database=khata --location=$REGION --type=firestore-native
# new projects: let Cloud Build build from source
NUM=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$NUM-compute@developer.gserviceaccount.com --role=roles/run.builder
gcloud iam service-accounts create khata-voice
SA=khata-voice@$PROJECT.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/aiplatform.user
gcloud projects add-iam-policy-binding $PROJECT --member=serviceAccount:$SA --role=roles/datastore.user
gcloud run deploy khata-voice --source . --region $REGION --allow-unauthenticated \
  --service-account $SA --max-instances 2 --memory 512Mi \
  --set-env-vars GOOGLE_GENAI_USE_ENTERPRISE=true,GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global,USE_FIRESTORE=true,FIRESTORE_DATABASE=khata,GEMINI_MODEL=gemini-3.8-flash
```

## Check after deploy

1. `curl $URL/api/config` shows `"agent":true`.
2. Open the URL, keep the engine on Gemini, tap Speak, say "Ramesh khata two kilo rice and one oil packet", tap again to send.
3. Confirm. In Firestore, see `shops/<id>/audit`.
4. If a toast says the agent is unavailable, run `gcloud run services logs read khata-voice --region $REGION --limit 50` and look for `agent failed:`.
