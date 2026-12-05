import { MongoClient, type Db } from 'mongodb'

declare global {
  // eslint-disable-next-line no-var
  var _hrMongoClientPromise: Promise<MongoClient> | undefined
}

export function getMongoDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI?.trim()
  if (!uri) {
    throw new Error('MONGODB_URI is not configured.')
  }

  if (!global._hrMongoClientPromise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8000,
    })
    global._hrMongoClientPromise = client.connect().catch((err) => {
      global._hrMongoClientPromise = undefined
      throw err
    })
  }

  const dbName = process.env.MONGODB_DB_NAME?.trim() || 'zivic_hr_portal'
  return global._hrMongoClientPromise.then((client) => client.db(dbName))
}
